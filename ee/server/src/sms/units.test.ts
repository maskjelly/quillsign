import { mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createOutboxSmsSender, createTwilioSmsSender, loadTwilioConfig, readSmsOutbox, selectSmsSender, SmsDeliveryError } from './adapter'
import { generateCode, hashCode, normalizeCode, verifyCodeHash } from './codes'
import { maskPhone, normalizePhone } from './phone'
import { smsBody } from './service'

const SID = `AC${'0123456789abcdef'.repeat(2)}`
const msg = { to: '+14155550123', body: 'Your code is 123456', meta: { kind: 'sms_verification' as const, envelopeId: 'env_1', recipientId: 'rcp_1', code: '123456' } }

describe('phone numbers', () => {
  it('normalizes formatted international numbers to E.164 and rejects national ones', () => {
    expect(normalizePhone('+1 (415) 555-0123')).toBe('+14155550123')
    expect(normalizePhone('0044 7700 900123')).toBe('+447700900123')
    expect(normalizePhone('+44.7700.900123')).toBe('+447700900123')
    for (const bad of ['4155550123', '+0123456789', '+1234', '+1234567890123456', 'call me', '+1 415 555 01a3']) expect(normalizePhone(bad)).toBeNull()
  })
  it('masks all but the country prefix and last four digits', () => {
    expect(maskPhone('+14155550123')).toBe('+1 ••••••0123')
    expect(maskPhone('+447700900123')).toBe('+44 ••••••0123')
    expect(maskPhone('+79161234567')).toBe('+7 ••••••4567')
  })
})

describe('codes', () => {
  it('are 6 digits, salted per code, bound to the recipient', () => {
    const codes = new Set(Array.from({ length: 200 }, generateCode))
    for (const c of codes) expect(c).toMatch(/^\d{6}$/)
    expect(codes.size).toBeGreaterThan(190)
    const h1 = hashCode('rcp_1', '012345')
    expect(h1).not.toContain('012345')
    expect(hashCode('rcp_1', '012345')).not.toBe(h1)
    expect(verifyCodeHash(h1, 'rcp_1', '012345')).toBe(true)
    expect(verifyCodeHash(h1, 'rcp_2', '012345')).toBe(false)
    expect(verifyCodeHash(h1, 'rcp_1', '012346')).toBe(false)
    expect(verifyCodeHash('garbage', 'rcp_1', '012345')).toBe(false)
    expect(normalizeCode(' 012-345 ')).toBe('012345')
    expect(normalizeCode('12345')).toBeNull()
  })
  it('texts carry no document details and an origin-bound WebOTP line', () => {
    expect(smsBody('042137', 'https://sign.example.com/app')).toBe(
      'Your Quillsign signing code is 042137. It expires in 10 minutes. Do not share it with anyone.\n\n@sign.example.com #042137',
    )
  })
})

describe('adapters', () => {
  it('outbox writes owner-only JSON that tests can read back', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'qs-sms-'))
    try {
      const sender = createOutboxSmsSender(dir, () => new Date('2026-12-24T10:00:00Z'))
      const { providerMessageId } = await sender.send(msg)
      expect(providerMessageId).toMatch(/^outbox_/)
      const [rec] = await readSmsOutbox(dir)
      expect(rec).toMatchObject({ to: msg.to, body: msg.body, meta: { code: '123456' }, sentAt: '2026-12-24T10:00:00.000Z' })
      if (process.platform !== 'win32') expect((await stat(path.join(dir, 'outbox', 'sms'))).mode & 0o077).toBe(0)
      expect(await readSmsOutbox(dir, { to: '+15550000000' })).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('Twilio is inert without credentials; production never falls back to the outbox', () => {
    const base = { dataDir: '/tmp/x', clock: () => new Date() }
    expect(loadTwilioConfig({})).toBeNull()
    expect(loadTwilioConfig({ TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: 'x' })).toBeNull() // no sender
    expect(loadTwilioConfig({ TWILIO_ACCOUNT_SID: 'nope', TWILIO_AUTH_TOKEN: 'x', TWILIO_FROM: '+15550001111' })).toBeNull()
    expect(selectSmsSender({ ...base, env: {}, nodeEnv: 'production' }).sender).toBeNull()
    expect(selectSmsSender({ ...base, env: { SMS_DRIVER: 'twilio' }, nodeEnv: 'development' })).toMatchObject({ sender: null, reason: expect.stringContaining('TWILIO') })
    expect(selectSmsSender({ ...base, env: { SMS_DRIVER: 'outbox' }, nodeEnv: 'production' }).sender).toBeNull()
    expect(selectSmsSender({ ...base, env: { SMS_DRIVER: 'off' }, nodeEnv: 'development' }).sender).toBeNull()
    expect(selectSmsSender({ ...base, env: {}, nodeEnv: 'development' }).sender?.name).toBe('outbox')
    const env = { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: 'secret', TWILIO_FROM: '+15550001111' }
    expect(selectSmsSender({ ...base, env, nodeEnv: 'production' }).sender?.name).toBe('twilio')
  })

  it('Twilio posts a form with basic auth and surfaces rejections without leaking the number or code', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const ok = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ sid: 'SM123' }), { status: 201 })
    }) as unknown as typeof fetch
    const sender = createTwilioSmsSender({ accountSid: SID, authToken: 'secret', from: null, messagingServiceSid: 'MG1' }, ok)
    expect(await sender.send(msg)).toEqual({ providerMessageId: 'SM123' })
    expect(calls[0]!.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`)
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers.authorization).toBe(`Basic ${Buffer.from(`${SID}:secret`).toString('base64')}`)
    expect(Object.fromEntries(new URLSearchParams(String(calls[0]!.init.body)))).toEqual({ To: msg.to, Body: msg.body, MessagingServiceSid: 'MG1' })

    const rejected = (async () => new Response(JSON.stringify({ code: 21211, message: `Invalid 'To' ${msg.to}` }), { status: 400 })) as unknown as typeof fetch
    const err = await createTwilioSmsSender({ accountSid: SID, authToken: 'secret', from: '+15550001111', messagingServiceSid: null }, rejected)
      .send(msg)
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SmsDeliveryError)
    expect((err as Error).message).toBe('Twilio rejected the message (400, code 21211)')
    expect((err as Error).message).not.toContain('5550123')
  })
})
