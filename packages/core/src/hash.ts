import type { JsonValue, Sha256Hex } from './api/common'

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

export function toHex(bytes: Uint8Array): string {
  let out = ''
  for (const b of bytes) out += HEX[b]
  return out
}

/** SHA-256 as 64 lowercase hex chars (Web Crypto; works in browsers and Node). */
export async function sha256Hex(data: Uint8Array | string): Promise<Sha256Hex> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  // Copy into a fresh ArrayBuffer-backed view: subtle.digest rejects SharedArrayBuffer views.
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return toHex(new Uint8Array(digest))
}

export const SHA256_HEX_RE = /^[0-9a-f]{64}$/

/**
 * Canonical JSON (docs/ARCHITECTURE.md §7): object keys sorted by UTF-16 code units at every depth,
 * no whitespace, undefined object values dropped, numbers via JSON.stringify.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (value === undefined) return 'null'
    if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('canonicalJson: non-finite number')
    if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
      throw new TypeError(`canonicalJson: unsupported ${typeof value}`)
    }
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`
}

export type { JsonValue }
