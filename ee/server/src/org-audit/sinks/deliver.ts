import { randomUUID } from 'node:crypto'
import { connect as tlsConnect, type ConnectionOptions } from 'node:tls'
import type { OrgAuditEvent } from '@quillsign/core'
import {
  TransportError,
  createHttpTransport,
  resolveSafe,
  signatureHeader,
  type Resolver,
  type SecretBox,
  type WebhookTransport,
} from '@quillsign/server/plugin-api'
import type { orgAuditSinks } from '../schema'
import { openSinkSecrets } from './secrets'

// SIEM delivery (task #101). Two transports:
//  - https: POST of a batch, signed like webhooks: `Quillsign-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, `${t}.${body}`)>`.
//    format json   -> {"source":"quillsign","sinkId","deliveryId","sentAt","events":[SiemEvent…]}
//    format ndjson -> one SiemEvent per line
//    2xx = delivered; anything else (including redirects) = failure, retried with backoff.
//  - syslog: RFC 5424 messages over TLS with RFC 5425 octet-counting framing; MSG = the SiemEvent JSON.
//    Delivered = every byte written and the TLS stream closed cleanly (syslog has no application ack).

export type SinkRow = typeof orgAuditSinks.$inferSelect

/** One event as streamed to a SIEM: the API event plus where it came from. */
export type SiemEvent = OrgAuditEvent & { source: 'quillsign'; workspaceId: string }

export interface DeliveryResult { ok: boolean; status: number | null; error: string | null; ms: number }

/** A minimal writable stream (tls.TLSSocket in production; tests may pass a net.Socket). */
export interface SyslogSocket {
  write(chunk: string | Uint8Array, cb?: (err?: Error | null) => void): boolean
  end(cb?: () => void): unknown
  destroy(err?: Error): unknown
  once(event: 'error', fn: (err: Error) => void): unknown
  once(event: 'close', fn: () => void): unknown
  once(event: 'secureConnect' | 'connect', fn: () => void): unknown
  setTimeout?(ms: number, fn?: () => void): unknown
}

export interface SyslogConnectOptions { host: string; address: string; port: number; ca: string | null; timeoutMs: number }
export type SyslogConnect = (opts: SyslogConnectOptions) => Promise<SyslogSocket>

export interface DelivererOptions {
  clock: () => Date
  /** APP_URL host, used as the syslog HOSTNAME. */
  appHost: string
  /** Self-host opt-in (AUDIT_SINKS_ALLOW_PRIVATE=1): SIEM collectors on private networks. Never in cloud. */
  allowPrivate: boolean
  httpTransport?: WebhookTransport
  syslogConnect?: SyslogConnect
  resolver?: Resolver
  timeoutMs?: number
  /** Instance key that opens the sealed signing secret and auth header value (task #188). */
  secrets: SecretBox
}

export const SINK_TIMEOUT_MS = 10_000

export function toSiemEvent(workspaceId: string, e: OrgAuditEvent): SiemEvent {
  return { source: 'quillsign', workspaceId, ...e }
}

export function httpsBody(sink: Pick<SinkRow, 'id' | 'format'>, events: SiemEvent[], deliveryId: string, now: Date): { body: string; contentType: string } {
  if (sink.format === 'ndjson') {
    return { body: events.map((e) => JSON.stringify(e)).join('\n') + '\n', contentType: 'application/x-ndjson' }
  }
  return {
    body: JSON.stringify({ source: 'quillsign', sinkId: sink.id, deliveryId, sentAt: now.toISOString(), events }),
    contentType: 'application/json',
  }
}

// ---------------------------------------------------------------- syslog (RFC 5424 / 5425)

const FACILITY_LOCAL0 = 16
const SEV_WARNING = 4
const SEV_INFO = 6

/** PRINTUSASCII without spaces, as RFC 5424 header fields require; '-' when empty. */
function headerField(s: string | null | undefined, max: number): string {
  const clean = (s ?? '').replace(/[^\x21-\x7e]/g, '').slice(0, max)
  return clean || '-'
}

export function syslogMessage(e: SiemEvent, appHost: string): string {
  const pri = FACILITY_LOCAL0 * 8 + (e.outcome === 'failure' ? SEV_WARNING : SEV_INFO)
  return `<${pri}>1 ${e.occurredAt} ${headerField(appHost, 255)} quillsign - ${headerField(e.type, 32)} - ${JSON.stringify(e)}`
}

/** RFC 5425 octet-counting frame: "<byte length> <message>". */
export function syslogFrame(message: string): string {
  return `${Buffer.byteLength(message, 'utf8')} ${message}`
}

const defaultSyslogConnect: SyslogConnect = (o) =>
  new Promise((resolve, reject) => {
    const opts: ConnectionOptions = {
      host: o.address,
      port: o.port,
      servername: o.host, // SNI + certificate hostname check against the configured name, not the pinned IP
      rejectUnauthorized: true,
      ...(o.ca ? { ca: o.ca } : {}),
    }
    const socket = tlsConnect(opts)
    const timer = setTimeout(() => socket.destroy(new Error(`No TLS connection within ${Math.round(o.timeoutMs / 1000)} s.`)), o.timeoutMs)
    socket.once('secureConnect', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.slice(0, 500)
}

export function createDeliverer(opts: DelivererOptions) {
  const timeoutMs = opts.timeoutMs ?? SINK_TIMEOUT_MS
  const http = opts.httpTransport ?? createHttpTransport({ requireHttps: true, allowPrivate: opts.allowPrivate, resolver: opts.resolver })
  const syslogConnect = opts.syslogConnect ?? defaultSyslogConnect

  async function deliverHttps(stored: SinkRow, events: SiemEvent[]): Promise<Omit<DeliveryResult, 'ms'>> {
    let sink: SinkRow
    try {
      sink = openSinkSecrets(opts.secrets, stored)
    } catch {
      return { ok: false, status: null, error: 'The signing secret or auth header cannot be decrypted with this server\'s key: rotate the secret and re-enter the header value.' }
    }
    if (!sink.url || !sink.secret) return { ok: false, status: null, error: 'The sink has no URL or signing secret.' }
    const now = opts.clock()
    const deliveryId = randomUUID()
    const { body, contentType } = httpsBody(sink, events, deliveryId, now)
    const headers: Record<string, string> = {
      'content-type': contentType,
      'user-agent': 'Quillsign-Audit/1',
      'quillsign-signature': signatureHeader(sink.secret, body, now),
      'quillsign-delivery': deliveryId,
      'quillsign-sink': sink.id,
    }
    if (sink.authHeaderName && sink.authHeaderValue) headers[sink.authHeaderName.toLowerCase()] = sink.authHeaderValue
    try {
      const res = await http({ url: sink.url, headers, body, timeoutMs })
      if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status, error: null }
      const detail = res.body.replace(/\s+/g, ' ').trim().slice(0, 200)
      return { ok: false, status: res.status, error: `HTTP ${res.status}${detail ? `: ${detail}` : ''}` }
    } catch (err) {
      if (err instanceof TransportError) return { ok: false, status: null, error: `${err.code}: ${err.message}` }
      return { ok: false, status: null, error: errorText(err) }
    }
  }

  async function deliverSyslog(sink: SinkRow, events: SiemEvent[]): Promise<Omit<DeliveryResult, 'ms'>> {
    if (!sink.host || !sink.port) return { ok: false, status: null, error: 'The sink has no host or port.' }
    let socket: SyslogSocket | null = null
    try {
      const [addr] = await resolveSafe(sink.host, { allowPrivate: opts.allowPrivate, resolver: opts.resolver })
      socket = await syslogConnect({ host: sink.host, address: addr!.address, port: sink.port, ca: sink.caCert, timeoutMs })
      const s = socket
      const payload = events.map((e) => syslogFrame(syslogMessage(e, opts.appHost))).join('')
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Syslog write did not finish within ${Math.round(timeoutMs / 1000)} s.`)), timeoutMs)
        s.once('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
        s.write(payload, (err) => {
          if (err) {
            clearTimeout(timer)
            reject(err)
            return
          }
          s.end(() => {
            clearTimeout(timer)
            resolve()
          })
        })
      })
      return { ok: true, status: null, error: null }
    } catch (err) {
      socket?.destroy()
      const code = (err as { code?: string }).code
      return { ok: false, status: null, error: code ? `${code}: ${errorText(err)}` : errorText(err) }
    }
  }

  return {
    async deliver(sink: SinkRow, events: SiemEvent[]): Promise<DeliveryResult> {
      const start = performance.now()
      const r = sink.kind === 'syslog' ? await deliverSyslog(sink, events) : await deliverHttps(sink, events)
      return { ...r, ms: Math.round(performance.now() - start) }
    },
  }
}

export type Deliverer = ReturnType<typeof createDeliverer>
