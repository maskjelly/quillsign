import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../config'
import type { MailMessage } from './index'
import { createResendMailer, MailSendError, RESEND_API_URL } from './resend'

const msg: MailMessage = {
  to: 'signer@example.com',
  subject: 'Please sign',
  text: 'Sign here',
  html: '<p>Sign here</p>',
  attachments: [{ filename: 'doc.pdf', contentType: 'application/pdf', content: new Uint8Array([37, 80, 68, 70]) }],
  meta: { kind: 'completed', envelopeId: 'env_123', links: { sign: 'http://x/sign/secret' } },
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

function setup(responses: (Response | Error)[], extra: { replyTo?: string; maxAttempts?: number } = {}) {
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = responses.shift()
    if (!r) throw new Error('unexpected fetch')
    if (r instanceof Error) throw r
    return r
  })
  const sleep = vi.fn(async (_ms: number) => {})
  const mailer = createResendMailer({ apiKey: 're_test', from: 'Quillsign <onboarding@resend.dev>', fetch: fetchMock as typeof fetch, sleep, ...extra })
  return { mailer, fetchMock, sleep }
}

describe('resend mailer', () => {
  it('posts the message with bearer auth, base64 attachments, reply-to and tags', async () => {
    const { mailer, fetchMock } = setup([json(200, { id: 'email_1' })], { replyTo: 'support@example.com' })
    await mailer.send(msg)
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(RESEND_API_URL)
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({ authorization: 'Bearer re_test', 'content-type': 'application/json' })
    const body = JSON.parse(String(init?.body))
    expect(body).toEqual({
      from: 'Quillsign <onboarding@resend.dev>',
      to: ['signer@example.com'],
      subject: 'Please sign',
      html: '<p>Sign here</p>',
      text: 'Sign here',
      reply_to: 'support@example.com',
      attachments: [{ filename: 'doc.pdf', content: 'JVBERg==', content_type: 'application/pdf' }],
      tags: [{ name: 'kind', value: 'completed' }, { name: 'envelope_id', value: 'env_123' }],
    })
    // Bearer links never leak into tags or anywhere outside the bodies.
    expect(JSON.stringify(body.tags)).not.toContain('secret')
  })

  it('omits reply_to and attachments when absent', async () => {
    const { mailer, fetchMock } = setup([json(200, { id: 'email_2' })])
    await mailer.send({ ...msg, attachments: undefined })
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))
    expect(body).not.toHaveProperty('reply_to')
    expect(body).not.toHaveProperty('attachments')
  })

  it('4xx is non-retryable and fails immediately', async () => {
    const { mailer, fetchMock, sleep } = setup([json(422, { name: 'validation_error', message: 'Invalid `to` field.', statusCode: 422 })])
    const err = await mailer.send(msg).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(MailSendError)
    expect(err).toMatchObject({ retryable: false, status: 422 })
    expect((err as Error).message).toContain('Invalid `to` field.')
    expect((err as Error).message).not.toContain('re_test')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(sleep).not.toHaveBeenCalled()
  })

  it('retries 429 (honouring Retry-After), 5xx and network errors, then succeeds', async () => {
    const { mailer, fetchMock, sleep } = setup([json(429, { message: 'slow down' }, { 'retry-after': '2' }), json(503, {}), json(200, { id: 'e' })])
    await mailer.send(msg)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 500])

    const net = setup([new TypeError('fetch failed'), json(200, { id: 'e' })])
    await net.mailer.send(msg)
    expect(net.fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after maxAttempts with a retryable error', async () => {
    const { mailer, fetchMock } = setup([json(500, {}), json(502, {})], { maxAttempts: 2 })
    await expect(mailer.send(msg)).rejects.toMatchObject({ name: 'MailSendError', retryable: true, status: 502 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('resend mail config', () => {
  it('auto-selects resend when RESEND_API_KEY is set and MAIL_DRIVER is not', () => {
    const c = loadConfig({ NODE_ENV: 'development', RESEND_API_KEY: 're_x' })
    expect(c.mailDriver).toBe('resend')
    expect(c.mailFrom).toBe('Quillsign <onboarding@resend.dev>')
    expect(loadConfig({ NODE_ENV: 'development', RESEND_API_KEY: 're_x', MAIL_DRIVER: 'outbox' }).mailDriver).toBe('outbox')
    expect(loadConfig({ NODE_ENV: 'development', RESEND_API_KEY: 're_x', MAIL_FROM: 'Quillsign <no-reply@signqill.com>' }).mailFrom).toBe('Quillsign <no-reply@signqill.com>')
    expect(loadConfig({ NODE_ENV: 'development' }).mailFrom).toBe('Quillsign <no-reply@localhost>')
  })

  it('requires RESEND_API_KEY for MAIL_DRIVER=resend', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', MAIL_DRIVER: 'resend' })).toThrow(/RESEND_API_KEY is required/)
  })
})
