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

/**
 * Bounds concurrent async work: at most `max` tasks run at once, the rest wait in FIFO order (task #232).
 * Bulk imports use one shared instance so their scrypt work cannot fill the libuv pool that login shares.
 */
export function createLimiter(max: number): { run<T>(task: () => Promise<T>): Promise<T>; readonly active: number; readonly waiting: number } {
  if (!Number.isInteger(max) || max < 1) throw new Error('limiter max must be a positive integer')
  let active = 0
  const queue: (() => void)[] = []
  const release = () => {
    active--
    queue.shift()?.()
  }
  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active >= max) await new Promise<void>((resolve) => queue.push(resolve))
      active++
      try {
        return await task()
      } finally {
        release()
      }
    },
    get active() {
      return active
    },
    get waiting() {
      return queue.length
    },
  }
}

/** Process-wide admission for import-time hashing: at most this many bulk scrypt runs at once, across all imports. */
export const BULK_HASH_CONCURRENCY = 2
export const bulkHashLimiter = createLimiter(BULK_HASH_CONCURRENCY)

/** hashPassword for bulk work (CSV imports, migrations): queued behind bulkHashLimiter so interactive logins keep pool threads. */
export function hashPasswordBulk(password: string): Promise<string> {
  return bulkHashLimiter.run(() => hashPassword(password))
}

/**
 * Non-blocking admission by count (task #246): at most `global` holders in all, and at most `perKey` per key.
 * tryAcquire returns a release function, or null when a bound is full; the caller answers "busy" instead of queueing.
 */
export function createAdmission(limits: { global: number; perKey: number }): {
  tryAcquire(key: string): (() => void) | null
  readonly total: number
  countFor(key: string): number
} {
  const { global, perKey } = limits
  if (!Number.isInteger(global) || global < 1 || !Number.isInteger(perKey) || perKey < 1) throw new Error('admission limits must be positive integers')
  let total = 0
  const byKey = new Map<string, number>()
  return {
    tryAcquire(key) {
      const held = byKey.get(key) ?? 0
      if (total >= global || held >= perKey) return null
      total++
      byKey.set(key, held + 1)
      let released = false
      return () => {
        if (released) return
        released = true
        total--
        const left = (byKey.get(key) ?? 1) - 1
        if (left > 0) byKey.set(key, left)
        else byKey.delete(key)
      }
    },
    get total() {
      return total
    },
    countFor(key) {
      return byKey.get(key) ?? 0
    },
  }
}

/** Bulk imports admitted at once (reading, parsing, hashing, storing): across the process and per workspace (task #246). */
export const BULK_IMPORT_MAX_GLOBAL = 8
export const BULK_IMPORT_MAX_PER_WORKSPACE = 2
export const bulkImportAdmission = createAdmission({ global: BULK_IMPORT_MAX_GLOBAL, perKey: BULK_IMPORT_MAX_PER_WORKSPACE })

let dummyHash: Promise<string> | null = null
/** Run a full scrypt verification against a dummy hash so unknown emails take as long as known ones. */
export async function burnPasswordCheck(password: string): Promise<false> {
  dummyHash ??= hashPassword('quillsign-dummy-password')
  await verifyPassword(password, await dummyHash)
  return false
}
