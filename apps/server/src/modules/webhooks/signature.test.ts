import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { computeSignature, newWebhookSecret, secretPrefixOf, signatureHeader, verifyWebhookSignature } from './signature'

// Webhook signatures: HMAC-SHA256 over `${t}.${body}` with a timestamp replay window (decision backend:webhooks).

const secret = 'whsec_test-secret'
const body = JSON.stringify({ id: 'whev_1', type: 'envelope.sent', data: { title: 'Lease — Ναι' } })
const now = new Date('2026-12-24T10:00:00.000Z')
const t = Math.floor(now.getTime() / 1000)

describe('webhook signatures', () => {
  it('signs t.body with HMAC-SHA256 and verifies the result', () => {
    const header = signatureHeader(secret, body, now)
    const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
    expect(header).toBe(`t=${t},v1=${expected}`)
    expect(verifyWebhookSignature(secret, header, body, { now })).toEqual({ ok: true, timestamp: t })
  })

  it('rejects a modified body, a wrong secret and a forged signature', () => {
    const header = signatureHeader(secret, body, now)
    expect(verifyWebhookSignature(secret, header, body.replace('Lease', 'Loan'), { now })).toEqual({ ok: false, reason: 'signature_mismatch' })
    expect(verifyWebhookSignature('whsec_other', header, body, { now })).toEqual({ ok: false, reason: 'signature_mismatch' })
    expect(verifyWebhookSignature(secret, `t=${t},v1=${'0'.repeat(64)}`, body, { now })).toEqual({ ok: false, reason: 'signature_mismatch' })
  })

  it('rejects replays outside the 5 minute window (both directions) and accepts inside it', () => {
    const header = signatureHeader(secret, body, now)
    const later = (s: number) => new Date(now.getTime() + s * 1000)
    expect(verifyWebhookSignature(secret, header, body, { now: later(299) }).ok).toBe(true)
    expect(verifyWebhookSignature(secret, header, body, { now: later(301) })).toEqual({ ok: false, reason: 'timestamp_out_of_range' })
    expect(verifyWebhookSignature(secret, header, body, { now: later(-301) })).toEqual({ ok: false, reason: 'timestamp_out_of_range' })
    expect(verifyWebhookSignature(secret, header, body, { now: later(30), toleranceSec: 10 }).ok).toBe(false)
  })

  it('a re-signed timestamp does not validate an old signature (timestamp is covered by the MAC)', () => {
    const old = signatureHeader(secret, body, now)
    const v1 = old.split('v1=')[1]
    expect(verifyWebhookSignature(secret, `t=${t + 600},v1=${v1}`, body, { now: new Date(now.getTime() + 600_000) })).toEqual({
      ok: false,
      reason: 'signature_mismatch',
    })
  })

  it('rejects malformed headers and accepts any matching v1 among several', () => {
    for (const h of [null, '', 'v1=abc', `t=${t}`, `t=abc,v1=${'a'.repeat(64)}`, `t=${t},v1=xyz`]) {
      expect(verifyWebhookSignature(secret, h, body, { now })).toEqual({ ok: false, reason: 'malformed' })
    }
    const good = computeSignature(secret, t, body)
    expect(verifyWebhookSignature(secret, `t=${t},v1=${'1'.repeat(64)},v1=${good}`, body, { now }).ok).toBe(true)
  })

  it('creates unguessable secrets with a short display prefix', () => {
    const a = newWebhookSecret()
    const b = newWebhookSecret()
    expect(a).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/)
    expect(a).not.toBe(b)
    expect(secretPrefixOf(a)).toBe(a.slice(0, 10))
  })
})
