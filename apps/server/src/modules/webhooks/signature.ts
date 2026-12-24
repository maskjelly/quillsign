import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { WEBHOOK_LIMITS } from '@quillsign/core/api/webhooks'

// Webhook signing (decision backend:webhooks). Header: `Quillsign-Signature: t=<unix seconds>,v1=<hex>`,
// v1 = HMAC-SHA256(secret, `${t}.${rawBody}`). Several v1 entries may appear (reserved for secret rollover).

export const SECRET_PREFIX = 'whsec_'

/** A new endpoint signing secret: whsec_ + 32 random bytes, base64url. */
export function newWebhookSecret(): string {
  return SECRET_PREFIX + randomBytes(32).toString('base64url')
}

/** What the UI shows to tell secrets apart (never enough to sign). */
export function secretPrefixOf(secret: string): string {
  return secret.slice(0, SECRET_PREFIX.length + 4)
}

export function computeSignature(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')
}

/** The header value for one delivery attempt. Each attempt is signed with a fresh timestamp. */
export function signatureHeader(secret: string, body: string, now: Date): string {
  const t = Math.floor(now.getTime() / 1000)
  return `t=${t},v1=${computeSignature(secret, t, body)}`
}

export type VerifyFailure = 'malformed' | 'timestamp_out_of_range' | 'signature_mismatch'

/**
 * Receiver-side verification (also documents the algorithm): parse the header, reject timestamps outside
 * the tolerance window (replay protection), compare every v1 in constant time.
 */
export function verifyWebhookSignature(
  secret: string,
  header: string | null | undefined,
  rawBody: string,
  opts: { now?: Date; toleranceSec?: number } = {},
): { ok: true; timestamp: number } | { ok: false; reason: VerifyFailure } {
  if (!header) return { ok: false, reason: 'malformed' }
  let t: number | null = null
  const sigs: string[] = []
  for (const part of header.split(',')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    if (k === 't' && /^\d{1,12}$/.test(v)) t = Number(v)
    else if (k === 'v1' && /^[0-9a-f]{64}$/.test(v)) sigs.push(v)
  }
  if (t === null || sigs.length === 0) return { ok: false, reason: 'malformed' }
  const now = Math.floor((opts.now ?? new Date()).getTime() / 1000)
  const tolerance = opts.toleranceSec ?? WEBHOOK_LIMITS.signatureToleranceSec
  if (Math.abs(now - t) > tolerance) return { ok: false, reason: 'timestamp_out_of_range' }
  const expected = Buffer.from(computeSignature(secret, t, rawBody), 'hex')
  const match = sigs.some((s) => timingSafeEqual(Buffer.from(s, 'hex'), expected))
  return match ? { ok: true, timestamp: t } : { ok: false, reason: 'signature_mismatch' }
}
