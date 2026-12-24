import { API_BASE } from './api/client'

// "Sign on your phone" (task #236): end-to-end encrypted handoff of a drawn signature from a phone to this desktop.
// The desktop makes an AES-GCM key with WebCrypto and puts it only in the QR link's URL fragment (#k=…), which
// browsers never send to a server. The phone encrypts the trimmed PNG and uploads ciphertext; the server relay
// (/api/sign-relay) only ever sees those bytes. The pair id is bound in as additional authenticated data.
// Uploads also need a write token (#w=…) made here; the server only gets its SHA-256, so a pair id seen in a log
// cannot be used to send a drawing (task #243). Received PNGs are size-checked from their header before any decode
// (task #244); the phone keeps its export inside the same limits.

/** Largest drawing either side accepts, in pixels. */
export const DRAWING_MAX_WIDTH = 2000
export const DRAWING_MAX_HEIGHT = 1000
export const DRAWING_MAX_PIXELS = DRAWING_MAX_WIDTH * DRAWING_MAX_HEIGHT

export interface RelayPair { pairId: string; readToken: string; expiresAt: string }

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/** The decrypted drawing is not a PNG within the size limits. */
export class DrawingRejected extends Error {}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/**
 * Width and height from a PNG's signature and IHDR chunk (the first chunk, bytes 8..32), without decoding it.
 * Null when it is not a PNG or is larger than the limits.
 */
export function pngSize(
  bytes: Uint8Array,
  max = { width: DRAWING_MAX_WIDTH, height: DRAWING_MAX_HEIGHT, pixels: DRAWING_MAX_PIXELS },
): { width: number; height: number } | null {
  if (bytes.length < 33) return null
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIGNATURE[i]) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (dv.getUint32(8) !== 13) return null
  if (String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return null
  const width = dv.getUint32(16)
  const height = dv.getUint32(20)
  if (width < 1 || height < 1 || width > max.width || height > max.height || width * height > max.pixels) return null
  return { width, height }
}

/** Scale (≤ 1) that fits a w×h drawing inside the limits; the phone applies it before export. */
export function fitScale(w: number, h: number, maxW = DRAWING_MAX_WIDTH, maxH = DRAWING_MAX_HEIGHT): number {
  return Math.min(1, maxW / w, maxH / h)
}

const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(16)))
async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

export class RelayError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function failed(res: Response): Promise<never> {
  let msg = 'Something went wrong. Please try again.'
  try {
    const body = (await res.json()) as { error?: { message?: string } }
    if (body.error?.message) msg = body.error.message
  } catch {
    // not JSON
  }
  throw new RelayError(res.status, msg)
}

export async function createPair(): Promise<{ pair: RelayPair; key: CryptoKey; link: string }> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key))
  const writeToken = randomToken()
  const res = await fetch(`${API_BASE}/sign-relay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writeHash: await sha256Hex(writeToken) }),
  })
  if (!res.ok) return failed(res)
  const pair = (await res.json()) as RelayPair
  const link = `${location.origin}/draw/${encodeURIComponent(pair.pairId)}#k=${b64url(raw)}&w=${writeToken}`
  return { pair, key, link }
}

/**
 * One poll: the decrypted PNG once the phone has sent it, else null. Throws RelayError (404 = expired), or
 * DrawingRejected when the bytes are not a PNG within DRAWING_MAX_* (checked from the header, before any decode).
 */
export async function pollPair(pair: RelayPair, key: CryptoKey, signal?: AbortSignal): Promise<Blob | null> {
  const res = await fetch(`${API_BASE}/sign-relay/${encodeURIComponent(pair.pairId)}`, {
    headers: { 'X-Relay-Token': pair.readToken },
    cache: 'no-store',
    signal,
  })
  if (res.status === 204) return null
  if (!res.ok) return failed(res)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const iv = bytes.slice(0, 12)
  const png = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(pair.pairId) },
    key,
    bytes.slice(12),
  )
  if (!pngSize(new Uint8Array(png))) throw new DrawingRejected('The drawing from your phone is not a usable image.')
  return new Blob([png], { type: 'image/png' })
}

/** Phone side: the write token from the page's URL fragment, or null when the link is incomplete. */
export function writeTokenFromFragment(hash: string): string | null {
  const w = new URLSearchParams(hash.replace(/^#/, '')).get('w')
  return w && /^[\w-]{16,64}$/.test(w) ? w : null
}

/** Phone side: the key from the page's URL fragment, or null when the link is incomplete. */
export async function keyFromFragment(hash: string): Promise<CryptoKey | null> {
  const k = new URLSearchParams(hash.replace(/^#/, '')).get('k')
  if (!k) return null
  try {
    return await crypto.subtle.importKey('raw', unb64url(k), 'AES-GCM', false, ['encrypt'])
  } catch {
    return null
  }
}

export async function sendDrawing(pairId: string, key: CryptoKey, writeToken: string, png: Blob): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(pairId) },
      key,
      await png.arrayBuffer(),
    ),
  )
  const body = new Uint8Array(12 + ct.length)
  body.set(iv)
  body.set(ct, 12)
  const res = await fetch(`${API_BASE}/sign-relay/${encodeURIComponent(pairId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Relay-Write-Token': writeToken },
    body,
  })
  if (!res.ok) return failed(res)
}
