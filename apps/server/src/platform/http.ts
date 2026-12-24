import { randomUUID } from 'node:crypto'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv, Deps } from './context'
import { redactPath } from './logger'

// Request-scoped middleware: deps injection, request id, client IP, security headers, access log.

export function injectDeps(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('deps', deps)
    c.set('requestId', c.req.header('x-request-id')?.slice(0, 64) || randomUUID())
    c.set('auth', null)
    c.set('clientIp', clientIp(c.req.raw, deps.config.trustProxy, c.env))
    await next()
  }
}

function clientIp(req: Request, trustProxy: boolean, env: unknown): string | null {
  if (trustProxy) {
    const xff = req.headers.get('x-forwarded-for')
    const first = xff?.split(',')[0]?.trim()
    if (first) return first
  }
  // @hono/node-server passes { incoming } as env.
  const incoming = (env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming
  return incoming?.socket?.remoteAddress ?? null
}

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

/** Security headers on every response (docs/ARCHITECTURE.md §14). */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next()
  const isSign = c.req.path.startsWith('/api/sign/') || c.req.path.startsWith('/sign/')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', isSign ? 'no-referrer' : 'same-origin')
  c.header('X-Frame-Options', 'DENY')
  if (c.req.path.startsWith('/api/')) {
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
  } else {
    c.header('Content-Security-Policy', CSP)
  }
}

/** One JSON line per request; paths are redacted (signer tokens never reach logs). */
export const accessLog: MiddlewareHandler<AppEnv> = async (c, next) => {
  const start = performance.now()
  await next()
  c.get('deps').log.info('request', {
    method: c.req.method,
    path: redactPath(new URL(c.req.url).pathname),
    status: c.res.status,
    ms: Math.round(performance.now() - start),
    requestId: c.get('requestId'),
  })
}
