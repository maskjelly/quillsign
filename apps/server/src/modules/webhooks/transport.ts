import http from 'node:http'
import https from 'node:https'
import type { LookupFunction } from 'node:net'
import { checkUrlPolicy, hostOf, resolveSafe, SsrfError, type Resolver, type SsrfCode } from './ssrf'

// HTTP transport for webhook deliveries: one POST, no redirects, no connection reuse, hard timeout,
// response body capped. The socket connects only to addresses resolveSafe() approved (pinned lookup).

export interface WebhookRequest { url: string; headers: Record<string, string>; body: string; timeoutMs: number }
export interface WebhookResponse { status: number; body: string }
export type TransportErrorCode = SsrfCode | 'timeout' | 'connection_failed'

export class TransportError extends Error {
  override name = 'TransportError'
  readonly code: TransportErrorCode
  constructor(code: TransportErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export type WebhookTransport = (req: WebhookRequest) => Promise<WebhookResponse>

export interface TransportPolicy {
  requireHttps: boolean
  allowPrivate: boolean
  resolver?: Resolver
}

const RESPONSE_CAP = 2048

export function createHttpTransport(policy: TransportPolicy): WebhookTransport {
  return async (req) => {
    let addresses
    let url: URL
    try {
      url = checkUrlPolicy(req.url, { requireHttps: policy.requireHttps })
      addresses = await resolveSafe(hostOf(url), { allowPrivate: policy.allowPrivate, resolver: policy.resolver })
    } catch (err) {
      if (err instanceof SsrfError) throw new TransportError(err.code, err.message)
      throw err
    }
    // Pinned lookup: Node asks for the host's addresses; answer only with the approved ones.
    const lookup = ((_host: string, opts: { all?: boolean }, cb: (...args: unknown[]) => void) => {
      if (opts?.all) cb(null, addresses)
      else cb(null, addresses[0]!.address, addresses[0]!.family)
    }) as unknown as LookupFunction

    const mod = url.protocol === 'https:' ? https : http
    return new Promise<WebhookResponse>((resolve, reject) => {
      let settled = false
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn()
      }
      const request = mod.request(
        url,
        {
          method: 'POST',
          headers: { ...req.headers, 'content-length': String(Buffer.byteLength(req.body)) },
          lookup,
          agent: false,
        },
        (res) => {
          const chunks: Buffer[] = []
          let size = 0
          res.on('data', (chunk: Buffer) => {
            if (size < RESPONSE_CAP) chunks.push(chunk)
            size += chunk.length
            if (size >= RESPONSE_CAP) {
              finish(() => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).subarray(0, RESPONSE_CAP).toString('utf8') }))
              res.destroy()
            }
          })
          res.on('end', () => finish(() => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })))
          res.on('error', (e) => finish(() => reject(new TransportError('connection_failed', e.message))))
        },
      )
      const timer = setTimeout(() => {
        finish(() => reject(new TransportError('timeout', `No response within ${Math.round(req.timeoutMs / 1000)} s.`)))
        request.destroy()
      }, req.timeoutMs)
      request.on('error', (e) => finish(() => reject(new TransportError('connection_failed', e.message))))
      request.end(req.body)
    })
  }
}
