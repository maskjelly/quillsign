import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from './context'
import { AppError } from './errors'

// In-memory fixed-window rate limiter (docs/ARCHITECTURE.md §5, §8). Disabled with RATE_LIMIT=off (non-prod).

interface Window { count: number; resetAt: number }

export class RateLimiter {
  private readonly windows = new Map<string, Window>()

  /** Count one hit; returns seconds to wait when over the limit, else 0. */
  hit(key: string, limit: number, windowMs: number, now = Date.now()): number {
    let w = this.windows.get(key)
    if (!w || w.resetAt <= now) {
      w = { count: 0, resetAt: now + windowMs }
      this.windows.set(key, w)
    }
    w.count++
    if (this.windows.size > 50_000) this.sweep(now)
    return w.count > limit ? Math.ceil((w.resetAt - now) / 1000) : 0
  }

  sweep(now = Date.now()) {
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k)
  }
}

export const sharedLimiter = new RateLimiter()

export interface RateLimitOptions {
  /** Distinguishes limits; combined with `key(c)`. */
  name: string
  limit: number
  windowMs: number
  /** Defaults to the client IP. */
  key?: (c: Parameters<MiddlewareHandler<AppEnv>>[0]) => string | Promise<string>
}

export function rateLimit(opts: RateLimitOptions, limiter = sharedLimiter): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const deps = c.get('deps')
    if (!deps.config.rateLimit) return next()
    const k = opts.key ? await opts.key(c) : (c.get('clientIp') ?? 'unknown')
    const wait = limiter.hit(`${opts.name}:${k}`, opts.limit, opts.windowMs, deps.clock().getTime())
    if (wait > 0) {
      throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', undefined, {
        'Retry-After': String(wait),
      })
    }
    return next()
  }
}
