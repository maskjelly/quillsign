import http from 'node:http'
import https from 'node:https'
import type { LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { hostOf, resolveSafe, type ResolvedAddress, type Resolver } from '@quillsign/server/plugin-api'

// Egress policy for server-side IdP requests (discovery, JWKS, token, userinfo; task #212). Cloud mode: the IdP
// host is resolved here, every address is checked with the webhook SSRF guard (private, loopback, link-local,
// metadata, ULA, v4-mapped...), and the socket is pinned to a vetted address so DNS cannot rebind between the
// check and the connection. TLS still verifies the certificate against the hostname (SNI = URL host).

/** Dials `url` using only `addresses` (already vetted by resolveSafe). */
export type IdpConnect = (url: URL, init: RequestInit, addresses: ResolvedAddress[]) => Promise<Response>

export interface IdpEgressOptions {
  /** Self-host without the opt-in: no address policy, requests go straight to `fetch`. */
  allowPrivate: boolean
  /** Used only when allowPrivate. Under the policy an injected fetch is never used (it would not dial the vetted addresses). */
  fetch?: typeof fetch
  /** Under the policy: replaces pinnedRequest (tests: in-process IdP). Only ever called with the vetted addresses. */
  connect?: IdpConnect
  resolver?: Resolver
}

export function createIdpFetch(opts: IdpEgressOptions): typeof fetch {
  if (opts.allowPrivate) return opts.fetch ?? fetch
  const connect = opts.connect ?? pinnedRequest
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const addresses = await resolveSafe(hostOf(url), { allowPrivate: false, resolver: opts.resolver })
    return connect(url, init ?? {}, addresses)
  }
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304])

/** One request over a socket that may only connect to `addresses`. No redirects are followed, no connection reuse. */
export function pinnedRequest(url: URL, init: RequestInit, addresses: ResolvedAddress[]): Promise<Response> {
  const lookup = ((_host: string, o: { all?: boolean }, cb: (...args: unknown[]) => void) => {
    if (o?.all) cb(null, addresses)
    else cb(null, addresses[0]!.address, addresses[0]!.family)
  }) as unknown as LookupFunction
  const headers = Object.fromEntries(new Headers(init.headers).entries())
  const body = init.body == null ? null : typeof init.body === 'string' ? init.body : String(init.body)
  if (body !== null) headers['content-length'] = String(Buffer.byteLength(body))
  const signal = init.signal ?? undefined
  const mod = url.protocol === 'https:' ? https : http

  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const req = mod.request(url, { method: init.method ?? 'GET', headers, lookup, agent: false }, (res) => {
      const status = res.statusCode ?? 0
      const resHeaders = new Headers()
      for (const [k, v] of Object.entries(res.headers)) {
        if (Array.isArray(v)) v.forEach((x) => resHeaders.append(k, x))
        else if (v !== undefined) resHeaders.set(k, v)
      }
      try {
        if (NULL_BODY_STATUS.has(status)) {
          res.resume()
          resolve(new Response(null, { status, headers: resHeaders }))
        } else {
          resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, { status, headers: resHeaders }))
        }
      } catch (err) {
        res.destroy()
        reject(err)
      }
    })
    // The caller's timeout also covers the body: aborting destroys the socket, which errors the response stream.
    signal?.addEventListener('abort', () => req.destroy(signal.reason instanceof Error ? signal.reason : new Error('aborted')), { once: true })
    req.on('error', reject)
    req.end(body ?? undefined)
  })
}
