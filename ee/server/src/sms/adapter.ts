import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

// SMS delivery seam (task #109). Like the mailer: a dev/test adapter that writes an on-disk outbox,
// and a Twilio adapter that stays inert unless its credentials are configured.
//
//   SMS_DRIVER=outbox|twilio|off   (default: twilio when its keys are set, else outbox outside production, else off)
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM (E.164 sender) or TWILIO_MESSAGING_SERVICE_SID

export interface SmsMessage {
  to: string // E.164
  body: string
  meta: {
    kind: 'sms_verification'
    envelopeId: string
    recipientId: string
    /** Only the outbox adapter persists it, so dev tooling and tests can read codes. */
    code: string
  }
}

export interface SmsSendResult {
  providerMessageId: string | null
}

export interface SmsSender {
  readonly name: 'outbox' | 'twilio'
  send(msg: SmsMessage): Promise<SmsSendResult>
}

export class SmsDeliveryError extends Error {
  readonly status: number | undefined
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'SmsDeliveryError'
    this.status = status
  }
}

// ---- dev/test outbox ----

export interface SmsOutboxRecord extends SmsMessage {
  id: string
  sentAt: string
}

const smsOutboxDir = (dataDir: string) => path.join(dataDir, 'outbox', 'sms')

/** Writes `${DATA_DIR}/outbox/sms/<ISO-time>-<id>.json`, owner-only (codes are secrets even in dev). */
export function createOutboxSmsSender(dataDir: string, clock: () => Date = () => new Date()): SmsSender {
  const dir = smsOutboxDir(dataDir)
  return {
    name: 'outbox',
    async send(msg) {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await chmod(dir, 0o700).catch(() => {})
      const id = randomUUID()
      const sentAt = clock().toISOString()
      const record: SmsOutboxRecord = { ...msg, id, sentAt }
      await writeFile(path.join(dir, `${sentAt.replace(/[:.]/g, '-')}-${id}.json`), JSON.stringify(record, null, 2), { mode: 0o600 })
      return { providerMessageId: `outbox_${id}` }
    },
  }
}

/** Outbox SMS, oldest first, optionally only those to `to`. */
export async function readSmsOutbox(dataDir: string, filter: { to?: string } = {}): Promise<SmsOutboxRecord[]> {
  const dir = smsOutboxDir(dataDir)
  let files: string[]
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort()
  } catch {
    return []
  }
  const records = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), 'utf8')) as SmsOutboxRecord))
  return records.filter((r) => !filter.to || r.to === filter.to)
}

// ---- Twilio ----

export interface TwilioConfig {
  accountSid: string
  authToken: string
  from: string | null
  messagingServiceSid: string | null
}

export function loadTwilioConfig(env: Record<string, string | undefined>): TwilioConfig | null {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim()
  const authToken = env.TWILIO_AUTH_TOKEN?.trim()
  const from = env.TWILIO_FROM?.trim() || null
  const messagingServiceSid = env.TWILIO_MESSAGING_SERVICE_SID?.trim() || null
  if (!accountSid || !authToken || (!from && !messagingServiceSid)) return null
  if (!/^AC[0-9a-fA-F]{32}$/.test(accountSid)) return null
  return { accountSid, authToken, from, messagingServiceSid }
}

export function createTwilioSmsSender(cfg: TwilioConfig, fetchImpl: typeof fetch = fetch): SmsSender {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`
  const auth = `Basic ${Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString('base64')}`
  return {
    name: 'twilio',
    async send(msg) {
      const form = new URLSearchParams({ To: msg.to, Body: msg.body })
      if (cfg.messagingServiceSid) form.set('MessagingServiceSid', cfg.messagingServiceSid)
      else if (cfg.from) form.set('From', cfg.from)
      let res: Response
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: form.toString(),
          signal: AbortSignal.timeout(10_000),
        })
      } catch (err) {
        throw new SmsDeliveryError(`Twilio request failed: ${err instanceof Error ? err.message : String(err)}`)
      }
      const body = (await res.json().catch(() => null)) as { sid?: unknown; message?: unknown; code?: unknown } | null
      if (!res.ok) {
        // Never include the destination number or the body (it holds the code) in errors.
        throw new SmsDeliveryError(`Twilio rejected the message (${res.status}${typeof body?.code === 'number' ? `, code ${body.code}` : ''})`, res.status)
      }
      return { providerMessageId: typeof body?.sid === 'string' ? body.sid : null }
    },
  }
}

// ---- selection ----

export interface SmsSenderChoice {
  sender: SmsSender | null
  /** Why no sender is configured (logged once at boot). */
  reason?: string
}

export function selectSmsSender(opts: {
  env: Record<string, string | undefined>
  nodeEnv: 'development' | 'test' | 'production'
  dataDir: string
  clock: () => Date
  fetch?: typeof fetch
}): SmsSenderChoice {
  const driver = (opts.env.SMS_DRIVER ?? '').trim().toLowerCase()
  const twilio = loadTwilioConfig(opts.env)
  if (driver === 'off') return { sender: null, reason: 'SMS_DRIVER=off' }
  if (driver === 'outbox') {
    if (opts.nodeEnv === 'production') return { sender: null, reason: 'the outbox SMS driver is not allowed in production' }
    return { sender: createOutboxSmsSender(opts.dataDir, opts.clock) }
  }
  if (driver === 'twilio' || (driver === '' && twilio)) {
    if (!twilio) return { sender: null, reason: 'SMS_DRIVER=twilio but TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM are not set' }
    return { sender: createTwilioSmsSender(twilio, opts.fetch) }
  }
  if (driver !== '') return { sender: null, reason: `unknown SMS_DRIVER "${driver}"` }
  if (opts.nodeEnv === 'production') return { sender: null, reason: 'no SMS provider configured' }
  return { sender: createOutboxSmsSender(opts.dataDir, opts.clock) }
}
