import type { SealCheckRequest } from '../api/seal'
import { toHex } from '../hash'

// Client side of the PAdES seal check (POST /api/verify/seal): find the PDF's last signature, hash the bytes its
// /ByteRange covers, and lift the CMS out of /Contents, all on this device. Only the CMS (a few KB: signed
// attributes, signature, certificates) and the digest leave it; the document never does. Pure and DOM-free, so the
// server's tests drive the same code path as the verify page.

/** Largest CMS we send (and the server accepts). Our seal reserves 8 KB; this leaves room for CA chains. */
export const SEAL_CMS_MAX_BYTES = 64 * 1024

export type ExtractedSeal =
  /** No usable /ByteRange signature in the file. */
  | { kind: 'not_sealed' }
  /** A signature dictionary we could not use (malformed ByteRange or /Contents, or an oversized CMS). */
  | { kind: 'invalid' }
  | { kind: 'signature'; request: SealCheckRequest }

interface Candidate {
  range: [number, number, number, number]
}

const BYTE_RANGE = new TextEncoder().encode('/ByteRange')
const isWs = (b: number) => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09 || b === 0x0c || b === 0x00
const isDigit = (b: number) => b >= 0x30 && b <= 0x39

function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from: number): number {
  const first = needle[0]!
  for (let i = hay.indexOf(first, from); i !== -1 && i + needle.length <= hay.length; i = hay.indexOf(first, i + 1)) {
    let j = 1
    while (j < needle.length && hay[i + j] === needle[j]) j++
    if (j === needle.length) return i
  }
  return -1
}

/** `/ByteRange [a b c d]` at `at` (pointing at the slash): the four integers, or null when malformed. */
function readByteRange(bytes: Uint8Array, at: number): [number, number, number, number] | null {
  let i = at + BYTE_RANGE.length
  while (i < bytes.length && isWs(bytes[i]!)) i++
  if (bytes[i] !== 0x5b) return null // [
  i++
  const out: number[] = []
  for (let k = 0; k < 4; k++) {
    while (i < bytes.length && isWs(bytes[i]!)) i++
    const start = i
    while (i < bytes.length && isDigit(bytes[i]!) && i - start < 16) i++
    if (i === start || isDigit(bytes[i] ?? 0)) return null
    const n = Number(new TextDecoder().decode(bytes.subarray(start, i)))
    if (!Number.isSafeInteger(n)) return null
    out.push(n)
  }
  while (i < bytes.length && isWs(bytes[i]!)) i++
  if (bytes[i] !== 0x5d) return null // ]
  return out as [number, number, number, number]
}

function hexValue(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30
  if (b >= 0x61 && b <= 0x66) return b - 0x57
  if (b >= 0x41 && b <= 0x46) return b - 0x37
  return -1
}

/**
 * The /Contents hex string in the ByteRange hole [from, to). Producers either leave the angle brackets inside the
 * hole (`<hex>`) or cover them (hole is the hex digits only); anything else in the hole is rejected.
 */
function readHole(bytes: Uint8Array, from: number, to: number): Uint8Array | null {
  let a = from
  let b = to
  if (bytes[a] === 0x3c && bytes[b - 1] === 0x3e) {
    a++
    b--
  } else if (!(bytes[a - 1] === 0x3c && bytes[b] === 0x3e)) {
    return null
  }
  // Decode at most what a CMS we accept could need; zero padding past that is skipped, anything else rejected.
  const out = new Uint8Array(Math.min(Math.ceil((b - a) / 2), SEAL_CMS_MAX_BYTES + 8))
  let n = 0
  let hi = -1
  for (let i = a; i < b; i++) {
    const c = bytes[i]!
    if (isWs(c)) continue
    const v = hexValue(c)
    if (v < 0) return null
    if (hi < 0) {
      hi = v
      continue
    }
    const byte = (hi << 4) | v
    hi = -1
    if (n < out.length) out[n++] = byte
    else if (byte !== 0) return null // too large to be a CMS we accept
  }
  if (hi >= 0) return null
  return out.subarray(0, n)
}

/** The DER object at the start of `buf` (trailing zero padding removed), or null if its header is not a DER SEQUENCE. */
export function trimDer(buf: Uint8Array): Uint8Array | null {
  if (buf.length < 2 || buf[0] !== 0x30) return null
  const first = buf[1]!
  let len: number
  let header: number
  if (first < 0x80) {
    len = first
    header = 2
  } else {
    const count = first & 0x7f
    if (count === 0 || count > 3 || buf.length < 2 + count) return null
    len = 0
    for (let k = 0; k < count; k++) len = len * 256 + buf[2 + k]!
    header = 2 + count
  }
  const total = header + len
  if (total > buf.length) return null
  for (let i = total; i < buf.length; i++) if (buf[i] !== 0) return null
  return buf.subarray(0, total)
}

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/**
 * Find the seal to check: the last signature whose ByteRange ends at end-of-file (the final revision), else the
 * last well-formed one (bytes were appended after it, so coversWholeFile is false). The ByteRange must be two
 * ascending, non-overlapping ranges inside the file with only the /Contents string between them.
 */
export async function extractSeal(bytes: Uint8Array): Promise<ExtractedSeal> {
  const found: Candidate[] = []
  let sawByteRange = false
  for (let at = indexOfBytes(bytes, BYTE_RANGE, 0); at !== -1; at = indexOfBytes(bytes, BYTE_RANGE, at + 1)) {
    sawByteRange = true
    const range = readByteRange(bytes, at)
    if (!range) continue
    const [a, b, c, d] = range
    if (b <= 0 || c <= a + b || d < 0 || c + d > bytes.length) continue
    found.push({ range })
  }
  if (found.length === 0) return sawByteRange ? { kind: 'invalid' } : { kind: 'not_sealed' }
  const pick = found.filter((f) => f.range[2] + f.range[3] === bytes.length).at(-1) ?? found.at(-1)!
  const [a, b, c, d] = pick.range

  const hole = readHole(bytes, a + b, c)
  const cms = hole && trimDer(hole)
  if (!cms || cms.length > SEAL_CMS_MAX_BYTES) return { kind: 'invalid' }

  const covered = new Uint8Array(b + d)
  covered.set(bytes.subarray(a, a + b), 0)
  covered.set(bytes.subarray(c, c + d), b)
  return {
    kind: 'signature',
    request: { cms: toBase64(cms), digest: toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', covered))), coversWholeFile: a === 0 && c + d === bytes.length },
  }
}
