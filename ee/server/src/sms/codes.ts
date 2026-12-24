import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

// One-time codes: 6 digits from the CSPRNG, stored salted + hashed and bound to the recipient.
// A 10^6 space is fine because a code lives 10 minutes and allows MAX_ATTEMPTS_PER_CODE guesses.

export const CODE_LENGTH = 6
export const CODE_TTL_MS = 10 * 60_000
export const RESEND_COOLDOWN_MS = 60_000
/** Codes a recipient may request in a rolling 24 h window (bounds cost and SMS pumping). */
export const MAX_SENDS_PER_DAY = 5
export const SEND_WINDOW_MS = 24 * 60 * 60_000
/** Wrong entries before a code is burned and a new one must be requested. */
export const MAX_ATTEMPTS_PER_CODE = 5
/** Wrong entries (across codes) before the recipient is locked until the sender re-saves the number. */
export const MAX_FAILED_TOTAL = 10
export const SMS_SESSION_MS = 12 * 60 * 60_000

export const CODE_RE = /^\d{6}$/

export function generateCode(): string {
  return String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0')
}

const digest = (salt: string, recipientId: string, code: string) => createHash('sha256').update(`${salt}:${recipientId}:${code}`).digest('hex')

export function hashCode(recipientId: string, code: string): string {
  const salt = randomBytes(16).toString('hex')
  return `${salt}$${digest(salt, recipientId, code)}`
}

export function verifyCodeHash(stored: string, recipientId: string, code: string): boolean {
  const [salt, hex] = stored.split('$')
  if (!salt || !hex) return false
  const a = Buffer.from(digest(salt, recipientId, code), 'hex')
  const b = Buffer.from(hex, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Accepts '123 456' / '123-456' as typed or pasted; null when it cannot be a code. */
export function normalizeCode(input: string): string | null {
  const s = input.replace(/[\s-]/g, '')
  return CODE_RE.test(s) ? s : null
}
