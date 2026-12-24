import { BlockList, isIP } from 'node:net'

// Client IP resolution behind reverse proxies (docs/ARCHITECTURE.md §5, TRUST_PROXY).
//
// X-Forwarded-For is a list every hop appends to: "client, proxy1, proxy2". Only the entries added by
// proxies we trust are meaningful; anything to their left may be client-supplied. So we walk the chain
// from the right (starting at the TCP peer) past trusted proxies and take the first untrusted address.

export type TrustProxy =
  /** Exactly `hops` reverse proxies sit in front of the server (the TCP peer is the first one). */
  | { kind: 'hops'; hops: number }
  /** Proxies are recognised by address: skip every trusted address from the right. */
  | { kind: 'list'; spec: string; isTrusted: (ip: string) => boolean }
  | null

const PRESETS: Record<string, string[]> = {
  loopback: ['127.0.0.0/8', '::1/128'],
  linklocal: ['169.254.0.0/16', 'fe80::/10'],
  private: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
}

const MAX_HOPS = 32

/**
 * Parse TRUST_PROXY. Throws with a readable message on a bad value.
 *  - `0` / `false` / empty: ignore X-Forwarded-For, use the socket address.
 *  - `1` / `true` / `N`: N reverse proxies in front of the server (hop count).
 *  - comma list of IPs, CIDRs and presets (`loopback`, `private`, `linklocal`): trusted proxy addresses.
 */
export function parseTrustProxy(raw: string | undefined): TrustProxy {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === '' || v === '0' || v === 'false') return null
  if (v === 'true') return { kind: 'hops', hops: 1 }
  if (/^\d+$/.test(v)) {
    const hops = Number(v)
    if (hops > MAX_HOPS) throw new Error(`TRUST_PROXY hop count must be at most ${MAX_HOPS}`)
    return { kind: 'hops', hops }
  }
  const list = new BlockList()
  for (const token of v.split(',').map((t) => t.trim()).filter(Boolean)) {
    for (const entry of PRESETS[token] ?? [token]) addEntry(list, entry, token)
  }
  return {
    kind: 'list',
    spec: v,
    isTrusted: (ip) => {
      const family = isIP(ip)
      return family !== 0 && list.check(ip, family === 6 ? 'ipv6' : 'ipv4')
    },
  }
}

function addEntry(list: BlockList, entry: string, token: string): void {
  const [addr = '', prefixRaw, extra] = entry.split('/')
  const ip = normalizeIp(addr)
  const family = ip ? isIP(ip) : 0
  const prefix = prefixRaw === undefined ? undefined : Number(prefixRaw)
  const max = family === 6 ? 128 : 32
  if (!ip || family === 0 || extra !== undefined || (prefix !== undefined && !(Number.isInteger(prefix) && prefix >= 0 && prefix <= max))) {
    throw new Error(`TRUST_PROXY: "${token}" is not a hop count, IP address, CIDR range or preset (loopback, private, linklocal)`)
  }
  const type = family === 6 ? 'ipv6' : 'ipv4'
  if (prefix === undefined) list.addAddress(ip, type)
  else list.addSubnet(ip, prefix, type)
}

/** Canonical form of one address token, or null if it isn't an IP: strips ports, brackets and IPv4-mapped IPv6. */
export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null
  let s = raw.trim()
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(s)
  if (bracketed) s = bracketed[1]!
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(s)) s = s.slice(0, s.lastIndexOf(':'))
  const mapped = /^::ffff:(\d{1,3}(\.\d{1,3}){3})$/i.exec(s)
  if (mapped) s = mapped[1]!
  if (s.length > 64 || isIP(s) === 0) return null
  return s.toLowerCase()
}

/**
 * The client address for a request. `peer` is the TCP socket's remote address (null when unknown,
 * e.g. in-process test requests). Never returns an unparseable header value.
 */
export function resolveClientIp(forwardedFor: string | null | undefined, peer: string | null | undefined, trust: TrustProxy): string | null {
  const socket = normalizeIp(peer)
  if (!trust || !forwardedFor) return socket
  // Right-most last: [...x-forwarded-for, socket peer]. Bound the work on absurd headers.
  const chain: (string | null)[] = forwardedFor.split(',').slice(-64).map(normalizeIp)
  chain.push(socket)

  let i: number
  if (trust.kind === 'hops') {
    i = Math.max(0, chain.length - 1 - trust.hops)
  } else {
    i = chain.length - 1
    while (i > 0 && chain[i] !== null && trust.isTrusted(chain[i]!)) i--
  }
  // A malformed entry where the client should be: fall back to the nearest well-formed hop to its right
  // (the trusted proxy that reported it), so throttles group on something real.
  while (i < chain.length && chain[i] === null) i++
  return chain[i] ?? null
}
