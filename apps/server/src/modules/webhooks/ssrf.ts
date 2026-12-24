import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

// SSRF guard for webhook delivery (decision backend:webhooks). Every destination is resolved, every
// resolved address is checked, and the connection is pinned to a checked address (no DNS rebinding window).
// Blocked: loopback, private, link-local (cloud metadata), CGNAT, multicast, reserved, documentation,
// benchmarking, unique-local and IPv4 embedded in IPv6 (mapped, NAT64, 6to4) when the IPv4 part is blocked.

export type SsrfCode = 'invalid_url' | 'https_required' | 'blocked_address' | 'dns_failed'

export class SsrfError extends Error {
  override name = 'SsrfError'
  readonly code: SsrfCode
  constructor(code: SsrfCode, message: string) {
    super(message)
    this.code = code
  }
}

export interface ResolvedAddress { address: string; family: 4 | 6 }
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>

export const systemResolver: Resolver = async (hostname) => {
  const all = await dnsLookup(hostname, { all: true, verbatim: true })
  return all.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }))
}

/** [prefix bytes, prefix length in bits] */
type Cidr = readonly [readonly number[], number]

const V4_BLOCKED: Cidr[] = [
  [[0], 8], // "this" network
  [[10], 8], // private
  [[100, 64], 10], // carrier-grade NAT
  [[127], 8], // loopback
  [[169, 254], 16], // link-local, cloud metadata (169.254.169.254)
  [[172, 16], 12], // private
  [[192, 0, 0], 24], // IETF protocol assignments
  [[192, 0, 2], 24], // TEST-NET-1
  [[192, 88, 99], 24], // 6to4 relay anycast
  [[192, 168], 16], // private
  [[198, 18], 15], // benchmarking
  [[198, 51, 100], 24], // TEST-NET-2
  [[203, 0, 113], 24], // TEST-NET-3
  [[224], 4], // multicast
  [[240], 4], // reserved + broadcast
]

const V6_BLOCKED: Cidr[] = [
  [[], 96], // ::/96: unspecified, loopback ::1, IPv4-compatible (deprecated)
  [[0x01, 0x00], 64], // 100::/64 discard
  [[0x20, 0x01, 0x00], 23], // 2001::/23 IETF special (Teredo, benchmarking, ORCHID)
  [[0x20, 0x01, 0x0d, 0xb8], 32], // documentation
  [[0x20, 0x02], 16], // 6to4 (deprecated; may embed any IPv4)
  [[0xfc], 7], // unique local
  [[0xfe, 0x80], 10], // link-local
  [[0xfe, 0xc0], 10], // site-local (deprecated)
  [[0xff], 8], // multicast
]

function inCidr(bytes: readonly number[], [prefix, bits]: Cidr): boolean {
  for (let i = 0; i < bits; i++) {
    const byte = i >> 3
    const mask = 0x80 >> (i & 7)
    if (((bytes[byte] ?? 0) & mask) !== ((prefix[byte] ?? 0) & mask)) return false
  }
  return true
}

function parseV4(s: string): number[] | null {
  const parts = s.split('.')
  if (parts.length !== 4) return null
  const out = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN))
  return out.every((n) => n >= 0 && n <= 255) ? out : null
}

function parseV6(input: string): number[] | null {
  let s = input.toLowerCase()
  const zone = s.indexOf('%')
  if (zone >= 0) s = s.slice(0, zone)
  let tail: number[] = []
  const lastColon = s.lastIndexOf(':')
  if (s.includes('.', lastColon)) {
    const v4 = parseV4(s.slice(lastColon + 1))
    if (!v4) return null
    tail = v4
    s = s.slice(0, lastColon + 1) + '0:0' // placeholder groups, replaced below
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const groups = (h: string) => (h === '' ? [] : h.split(':'))
  const head = groups(halves[0]!)
  const rest = halves.length === 2 ? groups(halves[1]!) : []
  const missing = 8 - head.length - rest.length
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest]
  const bytes: number[] = []
  for (const g of all) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null
    const n = parseInt(g, 16)
    bytes.push(n >> 8, n & 0xff)
  }
  if (tail.length) bytes.splice(12, 4, ...tail)
  return bytes.length === 16 ? bytes : null
}

/** True when the address must never be contacted (see the header comment). Unparseable = blocked. */
export function isBlockedAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) {
    const b = parseV4(address)
    return !b || V4_BLOCKED.some((c) => inCidr(b, c))
  }
  if (kind !== 6) return true
  const b = parseV6(address)
  if (!b) return true
  // IPv4-mapped (::ffff:0:0/96) and NAT64 (64:ff9b::/96, 64:ff9b:1::/48): judge the embedded IPv4.
  if (inCidr(b, [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff], 96]) || inCidr(b, [[0, 0x64, 0xff, 0x9b], 96])) {
    return isBlockedAddress(b.slice(12).join('.'))
  }
  if (inCidr(b, [[0, 0x64, 0xff, 0x9b, 0, 1], 48])) return true
  return V6_BLOCKED.some((c) => inCidr(b, c))
}

/** URL shape rules, checked on create/update and again before every delivery. */
export function checkUrlPolicy(raw: string, opts: { requireHttps: boolean }): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SsrfError('invalid_url', 'Enter a valid URL.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new SsrfError('invalid_url', 'Only http and https URLs are supported.')
  if (opts.requireHttps && url.protocol !== 'https:') throw new SsrfError('https_required', 'Webhook URLs must use https.')
  if (url.username || url.password) throw new SsrfError('invalid_url', 'Webhook URLs cannot contain credentials.')
  if (!url.hostname) throw new SsrfError('invalid_url', 'Enter a valid URL.')
  return url
}

export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[(.*)\]$/, '$1')
}

/**
 * Resolve `hostname` and return the addresses to connect to. Throws blocked_address when ANY resolved
 * address is blocked (a mixed answer is treated as hostile), unless allowPrivate (self-host opt-in).
 */
export async function resolveSafe(hostname: string, opts: { allowPrivate: boolean; resolver?: Resolver }): Promise<ResolvedAddress[]> {
  const literal = isIP(hostname)
  let addresses: ResolvedAddress[]
  if (literal) {
    addresses = [{ address: hostname, family: literal === 6 ? 6 : 4 }]
  } else {
    try {
      addresses = await (opts.resolver ?? systemResolver)(hostname)
    } catch {
      throw new SsrfError('dns_failed', `Could not resolve ${hostname}.`)
    }
    if (addresses.length === 0) throw new SsrfError('dns_failed', `Could not resolve ${hostname}.`)
  }
  if (!opts.allowPrivate && addresses.some((a) => isBlockedAddress(a.address))) {
    throw new SsrfError('blocked_address', 'The URL points to a private, loopback or reserved network address.')
  }
  return addresses
}
