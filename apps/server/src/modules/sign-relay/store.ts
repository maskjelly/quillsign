import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// "Sign on your phone" relay store (task #236). This file is the in-memory store (single process: self-host, tests);
// db-store.ts keeps the same guarantees in the sign_relay_pairs table for multi-instance deployments (STATE_STORE=db).
// In memory: no table, nothing survives a restart, and a pair
// lives at most RELAY_TTL_MS. It only ever holds ciphertext: the AES-GCM key stays in the QR code's URL fragment,
// which browsers never send to a server, so the relay cannot read the signature drawing it carries.
// Budgets (task #242): live pairs overall and per IP, and resident ciphertext bytes overall. A timer in routes.ts
// calls sweep() so expired pairs are released without traffic.
// Uploads (task #243) need a write token the desktop made and put only in the QR link's fragment; the server keeps
// just its SHA-256, so neither the pair id in a logged path nor the server's memory lets anyone upload.

export const RELAY_TTL_MS = 10 * 60 * 1000
export const RELAY_MAX_BYTES = 256 * 1024
export const RELAY_MAX_PAIRS = 2000
export const RELAY_MAX_PAIRS_PER_IP = 10
export const RELAY_MAX_TOTAL_BYTES = 64 * 1024 * 1024

interface Pair {
  readToken: Buffer
  writeHash: Buffer
  ip: string
  expiresAt: number
  ciphertext: Uint8Array | null
}

export interface RelayLimits {
  maxPairs: number
  maxPairsPerIp: number
  maxTotalBytes: number
  ttlMs: number
}

export type CreateResult =
  | { status: 'ok'; pairId: string; readToken: string; expiresAt: number }
  | { status: 'full' }
  | { status: 'ip_limit' }
export type AdmitResult = 'ok' | 'missing' | 'taken'
export type PutResult = AdmitResult | 'full'
export type TakeResult = { status: 'ready'; ciphertext: Uint8Array } | { status: 'pending' } | { status: 'missing' }

const id = () => randomBytes(16).toString('base64url')
export const sha256 = (s: string) => createHash('sha256').update(s).digest()
const HEX64 = /^[0-9a-f]{64}$/i

/** The desktop sends SHA-256(writeToken) as 64 hex chars; anything else is not a usable hash. */
export function parseWriteHash(hex: unknown): Buffer | null {
  return typeof hex === 'string' && HEX64.test(hex) ? Buffer.from(hex, 'hex') : null
}

/** What routes.ts needs from a store; RelayStore answers synchronously, DbRelayStore over the database. */
export interface RelayBackend {
  create(now: number, writeHash: Buffer, ip: string): CreateResult | Promise<CreateResult>
  admit(pairId: string, writeToken: string, now: number): AdmitResult | Promise<AdmitResult>
  hasRoom(n: number, now: number): boolean | Promise<boolean>
  put(pairId: string, writeToken: string, ciphertext: Uint8Array, now: number): PutResult | Promise<PutResult>
  take(pairId: string, readToken: string, now: number): TakeResult | Promise<TakeResult>
  sweep(now: number): void | Promise<void>
}

export const newPairId = id
export const newReadToken = id

export class RelayStore implements RelayBackend {
  private readonly pairs = new Map<string, Pair>()
  private readonly perIp = new Map<string, number>()
  private bytes = 0
  private readonly limits: RelayLimits

  constructor(limits: Partial<RelayLimits> = {}) {
    this.limits = {
      maxPairs: RELAY_MAX_PAIRS,
      maxPairsPerIp: RELAY_MAX_PAIRS_PER_IP,
      maxTotalBytes: RELAY_MAX_TOTAL_BYTES,
      ttlMs: RELAY_TTL_MS,
      ...limits,
    }
  }

  get size(): number {
    return this.pairs.size
  }

  /** Resident ciphertext bytes across all pairs. */
  get totalBytes(): number {
    return this.bytes
  }

  /** New pair. The read token goes only to the desktop that made it; writeHash is SHA-256 of the desktop's write token. */
  create(now: number, writeHash: Buffer, ip: string): CreateResult {
    this.sweep(now)
    if (this.pairs.size >= this.limits.maxPairs) return { status: 'full' }
    if ((this.perIp.get(ip) ?? 0) >= this.limits.maxPairsPerIp) return { status: 'ip_limit' }
    const pairId = id()
    const readToken = id()
    const expiresAt = now + this.limits.ttlMs
    this.pairs.set(pairId, { readToken: Buffer.from(readToken), writeHash, ip, expiresAt, ciphertext: null })
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1)
    return { status: 'ok', pairId, readToken, expiresAt }
  }

  /** Checked before the body is read: a live, empty pair and the right write token. A wrong token reads as missing. */
  admit(pairId: string, writeToken: string, now: number): AdmitResult {
    const p = this.live(pairId, now)
    if (!p || !timingSafeEqual(sha256(writeToken), p.writeHash)) return 'missing'
    return p.ciphertext ? 'taken' : 'ok'
  }

  /** Whether `n` more bytes fit the global budget right now. */
  hasRoom(n: number, _now?: number): boolean {
    return this.bytes + n <= this.limits.maxTotalBytes
  }

  /** The phone's single upload. */
  put(pairId: string, writeToken: string, ciphertext: Uint8Array, now: number): PutResult {
    const a = this.admit(pairId, writeToken, now)
    if (a !== 'ok') return a
    if (!this.hasRoom(ciphertext.length)) return 'full'
    this.pairs.get(pairId)!.ciphertext = ciphertext
    this.bytes += ciphertext.length
    return 'ok'
  }

  /** The desktop's poll: the ciphertext once (then the pair is gone), or pending. A wrong read token reads as missing. */
  take(pairId: string, readToken: string, now: number): TakeResult {
    const p = this.live(pairId, now)
    const given = Buffer.from(readToken)
    if (!p || given.length !== p.readToken.length || !timingSafeEqual(given, p.readToken)) return { status: 'missing' }
    if (!p.ciphertext) return { status: 'pending' }
    this.remove(pairId, p)
    return { status: 'ready', ciphertext: p.ciphertext }
  }

  /** Release expired pairs. Map iteration is insertion order and every pair has the same TTL, so they are at the front. */
  sweep(now: number): void {
    for (const [k, p] of this.pairs) {
      if (p.expiresAt > now) break
      this.remove(k, p)
    }
  }

  private live(pairId: string, now: number): Pair | null {
    const p = this.pairs.get(pairId)
    if (!p) return null
    if (p.expiresAt <= now) {
      this.remove(pairId, p)
      return null
    }
    return p
  }

  private remove(pairId: string, p: Pair): void {
    this.pairs.delete(pairId)
    if (p.ciphertext) this.bytes -= p.ciphertext.length
    const n = (this.perIp.get(p.ip) ?? 1) - 1
    if (n > 0) this.perIp.set(p.ip, n)
    else this.perIp.delete(p.ip)
  }
}
