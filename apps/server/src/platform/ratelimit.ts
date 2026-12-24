import { lt, sql } from 'drizzle-orm'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv, Deps } from './context'
import type { Db } from './db'
import { AppError } from './errors'
import { rateLimits } from './schema'

// Fixed-window rate limiter (docs/ARCHITECTURE.md §5, §8). Disabled with RATE_LIMIT=off (non-prod).
// Two stores behind one RateLimitStore shape:
//  - RateLimiter (below): in memory, for a single process (self-host, tests);
//  - DbRateLimiter: counters in the rate_limits table, shared by every instance (STATE_STORE=db, default on Vercel).
// stateLimiter(deps, …) picks one from deps.config.stateStore; rateLimit() and the module helpers go through it.
//
// In-memory store:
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

export interface RateLimitStore {
  /** Count one hit; resolves to seconds to wait when over the limit, else 0. */
  hit(key: string, limit: number, windowMs: number, now?: number): number | Promise<number>
}

export class RateLimiter implements RateLimitStore {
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

/** How often (at most) one DbRateLimiter deletes expired counter rows. */
export const DB_CLEANUP_INTERVAL_MS = 60_000

/**
 * Shared fixed-window counters in the rate_limits table. Windows are aligned to multiples of windowMs (epoch ms),
 * so every instance agrees on the current window; one atomic upsert per hit
 * (INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count) counts it. Expired rows are deleted
 * lazily, at most once per DB_CLEANUP_INTERVAL_MS per instance. `namespace` keeps separate limiters' keys apart.
 */
export class DbRateLimiter implements RateLimitStore {
  private nextCleanup = 0
  private readonly db: Db
  private readonly namespace: string

  constructor(db: Db, namespace: string) {
    this.db = db
    this.namespace = namespace
  }

  async hit(key: string, limit: number, windowMs: number, now = Date.now()): Promise<number> {
    if (now >= this.nextCleanup) {
      this.nextCleanup = now + DB_CLEANUP_INTERVAL_MS
      await this.sweep(now)
    }
    const windowStart = Math.floor(now / windowMs) * windowMs
    const expiresAt = windowStart + windowMs
    const [row] = await this.db
      .insert(rateLimits)
      .values({ key: `${this.namespace}:${key}`, windowStart, count: 1, expiresAt })
      .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.windowStart], set: { count: sql`${rateLimits.count} + 1` } })
      .returning({ count: rateLimits.count })
    return row!.count > limit ? Math.max(1, Math.ceil((expiresAt - now) / 1000)) : 0
  }

  /** Delete every expired counter (any namespace). */
  async sweep(now = Date.now()): Promise<void> {
    await this.db.delete(rateLimits).where(lt(rateLimits.expiresAt, now + 1))
  }
}

const dbLimiters = new WeakMap<Db, Map<string, DbRateLimiter>>()

/**
 * The limiter a module should count against: `memory` (its own in-process RateLimiter) for a single process, or a
 * DbRateLimiter over deps.db under `namespace` when deps.config.stateStore is 'db'.
 */
export function stateLimiter(deps: Pick<Deps, 'config' | 'db'>, namespace: string, memory: RateLimitStore): RateLimitStore {
  if (deps.config.stateStore !== 'db') return memory
  let byNs = dbLimiters.get(deps.db)
  if (!byNs) dbLimiters.set(deps.db, (byNs = new Map()))
  let l = byNs.get(namespace)
  if (!l) byNs.set(namespace, (l = new DbRateLimiter(deps.db, namespace)))
  return l
}

export interface RateLimitOptions {
  /** Distinguishes limits; combined with `key(c)`. */
  name: string
  limit: number
  windowMs: number
  /** Defaults to the client IP. */
  key?: (c: Parameters<MiddlewareHandler<AppEnv>>[0]) => string | Promise<string>
}

/** `limiter` defaults to the shared in-memory limiter, or the shared DB counters when STATE_STORE=db. */
export function rateLimit(opts: RateLimitOptions, limiter?: RateLimitStore): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const deps = c.get('deps')
    if (!deps.config.rateLimit) return next()
    const k = opts.key ? await opts.key(c) : (c.get('clientIp') ?? 'unknown')
    const wait = await (limiter ?? stateLimiter(deps, 'api', sharedLimiter)).hit(`${opts.name}:${k}`, opts.limit, opts.windowMs, deps.clock().getTime())
    if (wait > 0) {
      throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', undefined, {
        'Retry-After': String(wait),
      })
    }
    return next()
  }
}
