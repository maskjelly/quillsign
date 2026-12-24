import { randomBytes as nodeRandomBytes, scrypt, timingSafeEqual as nodeTimingSafeEqual, createHash } from 'node:crypto'
import { randomToken } from '@quillsign/core'

// Server crypto helpers (docs/ARCHITECTURE.md §5, §8). Node crypto only, no native addons.

export { randomToken }

/** Synchronous SHA-256 hex of a string or bytes (token lookups). Core's sha256Hex is the async Web Crypto twin. */
export function sha256HexSync(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Constant-time string comparison (CSRF tokens, etc.). */
export function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) {
    nodeTimingSafeEqual(ab, ab)
    return false
  }
  return nodeTimingSafeEqual(ab, bb)
}

// scrypt parameters (decision arch:auth): N=2^15, r=8, p=1, 16-byte salt, 64-byte key.
const N = 32768
const R = 8
const P = 1
const KEYLEN = 64
const MAXMEM = 128 * N * R * 2

function scryptAsync(password: string, salt: Buffer, n: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, keylen, { N: n, r, p, maxmem: Math.max(MAXMEM, 128 * n * r * 2) }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}

/** Hash a password or access code: `scrypt$N$r$p$saltB64$hashB64`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = nodeRandomBytes(16)
  const key = await scryptAsync(password, salt, N, R, P, KEYLEN)
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [n, r, p] = parts.slice(1, 4).map(Number) as [number, number, number]
  const salt = Buffer.from(parts[4]!, 'base64')
  const expected = Buffer.from(parts[5]!, 'base64')
  if (!n || !r || !p || expected.length === 0) return false
  const key = await scryptAsync(password, salt, n, r, p, expected.length)
  return nodeTimingSafeEqual(key, expected)
}

let dummyHash: Promise<string> | null = null
/** Run a full scrypt verification against a dummy hash so unknown emails take as long as known ones. */
export async function burnPasswordCheck(password: string): Promise<false> {
  dummyHash ??= hashPassword('quillsign-dummy-password')
  await verifyPassword(password, await dummyHash)
  return false
}
