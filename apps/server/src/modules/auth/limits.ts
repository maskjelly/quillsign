import type { Context } from 'hono'
import type { AppEnv, Deps } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { RateLimiter, stateLimiter } from '../../platform/ratelimit'

// Auth rate limits (docs/ARCHITECTURE.md §8). Applied inside handlers, after the body is validated,
// because several keys include the (normalized) email. One limiter per app instance (Deps), so test
// apps never share counters. With STATE_STORE=db the counters are shared by every instance (platform/ratelimit.ts).
// Disabled with RATE_LIMIT=off (non-production only).

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

export const AUTH_LIMITS = {
  signup: { limit: 10, windowMs: HOUR }, // per IP
  login: { limit: 10, windowMs: MINUTE }, // per IP + email
  loginIp: { limit: 60, windowMs: MINUTE }, // per IP, any email (credential stuffing)
  resetRequest: { limit: 5, windowMs: HOUR }, // per IP + email
  resetRequestIp: { limit: 20, windowMs: HOUR }, // per IP, any email (checked first: caps keys one IP can allocate)
  resetRequestAccount: { limit: 10, windowMs: HOUR }, // per email, any IP (caps reset mail to one inbox)
  tokenRedeem: { limit: 30, windowMs: HOUR }, // per IP: reset confirm, verify email
  resendVerify: { limit: 5, windowMs: HOUR }, // per user
  changePassword: { limit: 10, windowMs: HOUR }, // per user
} as const

const limiters = new WeakMap<Deps, RateLimiter>()

export async function authLimit(c: Context<AppEnv>, name: keyof typeof AUTH_LIMITS, key: string): Promise<void> {
  const deps = c.get('deps')
  if (!deps.config.rateLimit) return
  let limiter = limiters.get(deps)
  if (!limiter) limiters.set(deps, (limiter = new RateLimiter()))
  const { limit, windowMs } = AUTH_LIMITS[name]
  const wait = await stateLimiter(deps, 'auth', limiter).hit(`${name}:${key}`, limit, windowMs, deps.clock().getTime())
  if (wait > 0) {
    throw new AppError('rate_limited', 'Too many attempts. Please wait a moment and try again.', undefined, { 'Retry-After': String(wait) })
  }
}

export const ipOf = (c: Context<AppEnv>) => c.get('clientIp') ?? 'unknown'
