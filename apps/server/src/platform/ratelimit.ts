import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from './context'
import { AppError } from './errors'

// In-memory fixed-window rate limiter (docs/ARCHITECTURE.md §5, §8). Disabled with RATE_LIMIT=off (non-prod).
//
// Memory is bounded and every operation is O(1) amortized, even under key-spraying traffic:
//  - windows are grouped by length, and each group keeps a FIFO of windows in start order, so expired
//    windows are always at the front of the queue and are popped as we go (each window is popped once);
//  - past `maxKeys` live windows, the oldest-started window is evicted (fails open for that key only).
// (A FIFO with a moving head rather than Map iteration order: V8 keeps deleted Map slots at the front
// until a rehash, which would make "look at the oldest entry" O(deleted entries).)

interface Window { count: number; resetAt: number; key: string }

class Group {
  readonly windows = new Map<string, Window>()
  private queue: (Window | undefined)[] = []
  private head = 0

  readonly windowMs: number

  constructor(windowMs: number) {
    this.windowMs = windowMs
  }

  push(w: Window): void {
    this.queue.push(w)
  }

  /** Oldest window that is still live in `windows` (skipping replaced ones), without removing it. */
  peek(): Window | undefined {
    while (this.head < this.queue.length) {
      const w = this.queue[this.head]
      if (w && this.windows.get(w.key) === w) return w
      this.advance()
    }
    return undefined
  }

  /** Remove the window `peek()` returned. */
  shift(): void {
    const w = this.queue[this.head]
    if (w && this.windows.get(w.key) === w) this.windows.delete(w.key)
    this.advance()
  }

  private advance(): void {
    this.queue[this.head++] = undefined // release for GC before the next compaction
    if (this.head > 1024 && this.head * 2 > this.queue.length) {
      this.queue = this.queue.slice(this.head)
      this.head = 0
    }
  }
}

export const DEFAULT_MAX_KEYS = 100_000

export class RateLimiter {
  private readonly groups = new Map<number, Group>()
  private live = 0

  private readonly maxKeys: number

  constructor(maxKeys = DEFAULT_MAX_KEYS) {
    this.maxKeys = maxKeys
  }

  /** Number of windows currently held. */
  get size(): number {
    return this.live
  }

  /** Count one hit; returns seconds to wait when over the limit, else 0. */
  hit(key: string, limit: number, windowMs: number, now = Date.now()): number {
    this.sweep(now)
    let group = this.groups.get(windowMs)
    if (!group) this.groups.set(windowMs, (group = new Group(windowMs)))
    let w = group.windows.get(key)
    if (w && w.resetAt <= now) {
      // Only reachable if the clock went backwards past the sweep; its queue entry goes stale.
      group.windows.delete(key)
      this.live--
      w = undefined
    }
    if (!w) {
      if (this.live >= this.maxKeys) this.evictOldest()
      w = { count: 0, resetAt: now + windowMs, key }
      group.windows.set(key, w)
      group.push(w)
      this.live++
    }
    w.count++
    return w.count > limit ? Math.ceil((w.resetAt - now) / 1000) : 0
  }

  /** Drop expired windows: O(expired + number of distinct window lengths). */
  sweep(now = Date.now()): void {
    for (const group of this.groups.values()) {
      for (let w = group.peek(); w && w.resetAt <= now; w = group.peek()) {
        group.shift()
        this.live--
      }
    }
  }

  private evictOldest(): void {
    let victim: Group | undefined
    let oldestStart = Infinity
    for (const group of this.groups.values()) {
      const w = group.peek()
      if (w && w.resetAt - group.windowMs < oldestStart) {
        oldestStart = w.resetAt - group.windowMs
        victim = group
      }
    }
    if (victim) {
      victim.shift()
      this.live--
    }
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
