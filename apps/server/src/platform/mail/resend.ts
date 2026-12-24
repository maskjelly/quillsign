import type { Mailer, MailMessage } from './index'

export const RESEND_API_URL = 'https://api.resend.com/emails'

/**
 * A failed send. `retryable` is true for transient failures (network, 429, 5xx) and false for requests Resend
 * will keep rejecting (bad address, unverified sender, invalid key: other 4xx).
 */
export class MailSendError extends Error {
  override name = 'MailSendError'
  readonly retryable: boolean
  /** HTTP status from Resend; null for network failures. */
  readonly status: number | null
  /** From Retry-After on 429/503, clamped to 30s. */
  readonly retryAfterMs: number | undefined
  constructor(message: string, retryable: boolean, status: number | null, options?: { cause?: unknown; retryAfterMs?: number }) {
    super(message, options)
    this.retryable = retryable
    this.status = status
    this.retryAfterMs = options?.retryAfterMs
  }
}

export interface ResendMailerOptions {
  apiKey: string
  from: string
  replyTo?: string
  fetch?: typeof fetch
  /** Attempts per send for retryable failures (default 3). */
  maxAttempts?: number
  /** Backoff before attempt n+1 (ms); Retry-After wins when Resend sends one. Injectable for tests. */
  sleep?: (ms: number) => Promise<void>
}

/** Production mailer over Resend's HTTP API (POST /emails). No SDK; the key is only ever sent as a Bearer header. */
export function createResendMailer(opts: ResendMailerOptions): Mailer {
  const doFetch = opts.fetch ?? fetch
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3)
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))

  return {
    async send(msg) {
      const body = JSON.stringify(toResendPayload(msg, opts.from, opts.replyTo))
      for (let attempt = 1; ; attempt++) {
        try {
          return await sendOnce(doFetch, opts.apiKey, body)
        } catch (err) {
          const e = err instanceof MailSendError ? err : new MailSendError('Resend request failed', true, null, { cause: err })
          if (!e.retryable || attempt >= maxAttempts) throw e
          await sleep(retryDelayMs(e, attempt))
        }
      }
    },
  }
}

export function toResendPayload(msg: MailMessage, from: string, replyTo?: string) {
  return {
    from,
    to: [msg.to],
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...(msg.attachments?.length
      ? {
          attachments: msg.attachments.map((a) => ({
            filename: a.filename,
            content: Buffer.from(a.content.buffer, a.content.byteOffset, a.content.byteLength).toString('base64'),
            content_type: a.contentType,
          })),
        }
      : {}),
    // Tags: ASCII letters, digits, '_' and '-' only. Never put tokens or links here.
    tags: [{ name: 'kind', value: msg.meta.kind }, ...(msg.meta.envelopeId ? [{ name: 'envelope_id', value: tagSafe(msg.meta.envelopeId) }] : [])],
  }
}

async function sendOnce(doFetch: typeof fetch, apiKey: string, body: string): Promise<void> {
  let res: Response
  try {
    res = await doFetch(RESEND_API_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body,
    })
  } catch (err) {
    throw new MailSendError('Resend request failed (network)', true, null, { cause: err })
  }
  if (res.ok) return
  const detail = await res.text().then((t) => resendMessage(t)).catch(() => '')
  const retryable = res.status === 429 || res.status >= 500
  const retryAfter = Number(res.headers.get('retry-after'))
  const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 30_000) : undefined
  throw new MailSendError(`Resend rejected the email (HTTP ${res.status})${detail ? `: ${detail}` : ''}`, retryable, res.status, { retryAfterMs })
}

function retryDelayMs(err: MailSendError, attempt: number): number {
  return err.retryAfterMs ?? Math.min(250 * 2 ** (attempt - 1), 5_000)
}

/** Resend errors are `{ name, message, statusCode }`; keep only the message, clamped. */
function resendMessage(text: string): string {
  try {
    const m = (JSON.parse(text) as { message?: unknown }).message
    return typeof m === 'string' ? m.slice(0, 300) : ''
  } catch {
    return ''
  }
}

function tagSafe(v: string): string {
  return v.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256)
}
