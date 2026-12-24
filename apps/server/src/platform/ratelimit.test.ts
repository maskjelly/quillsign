import { sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../testing/index'
import type { AppEnv } from './context'
import { createDb } from './db'
import { AppError } from './errors'
import { parseTrustProxy } from './proxy'
import { DB_CLEANUP_INTERVAL_MS, DbRateLimiter, RateLimiter, rateLimit, sharedLimiter, stateLimiter } from './ratelimit'

// Task #92: bounded limiter state, amortized expiry, aggregate reset limits.

describe('RateLimiter', () => {
  it('counts within a window and reports the wait', () => {
    const rl = new RateLimiter()
    expect(rl.hit('a', 2, 60_000, 0)).toBe(0)
    expect(rl.hit('a', 2, 60_000, 1_000)).toBe(0)
    expect(rl.hit('a', 2, 60_000, 2_000)).toBe(58)
    expect(rl.hit('a', 2, 60_000, 60_000)).toBe(0) // new window
  })

  it('expires windows as time passes, per window length', () => {
    const rl = new RateLimiter()
    for (let i = 0; i < 1000; i++) rl.hit(`short:${i}`, 5, 1_000, 0)
    for (let i = 0; i < 10; i++) rl.hit(`long:${i}`, 5, 3_600_000, 0)
    expect(rl.size).toBe(1010)
    rl.hit('x', 5, 1_000, 1_000) // sweeps the expired short windows on the way
    expect(rl.size).toBe(11)
    rl.sweep(3_600_000)
    expect(rl.size).toBe(0)
  })

  it('never holds more than maxKeys windows, evicting the oldest first', () => {
    const rl = new RateLimiter(100)
    for (let i = 0; i < 10_000; i++) rl.hit(`k:${i}`, 1, 60_000, i)
    expect(rl.size).toBe(100)
    // The newest key is still being counted; the oldest was evicted.
    expect(rl.hit('k:9999', 1, 60_000, 10_000)).toBeGreaterThan(0)
    expect(rl.hit('k:0', 1, 60_000, 10_000)).toBe(0)
  })

  it('stays fast under key spraying (no full scans per hit)', () => {
    const rl = new RateLimiter(50_000)
    const start = performance.now()
    for (let i = 0; i < 300_000; i++) rl.hit(`spray:${i}`, 5, 60_000, Math.floor(i / 10))
    expect(rl.size).toBeLessThanOrEqual(50_000)
    // The old implementation scanned the whole map on every hit above 50k keys (~minutes here).
    expect(performance.now() - start).toBeLessThan(3_000)
  })

  it('survives a clock moving backwards', () => {
    const rl = new RateLimiter()
    rl.hit('a', 1, 1_000, 5_000)
    expect(rl.hit('a', 1, 1_000, 6_500)).toBe(0) // expired, renewed
    expect(rl.hit('a', 1, 1_000, 6_000)).toBeGreaterThan(0)
    expect(rl.size).toBe(1)
  })
})

describe('DbRateLimiter (counters shared by several instances)', () => {
  let t: TestApp | undefined
  afterEach(async () => t?.close())

  /** Two limiters over two connections to one database file: two server instances. */
  async function twoInstances() {
    t = await createTestApp({ stateStore: 'db' })
    const second = createDb(t.config.databaseUrl)
    const close = t.close
    t.close = async () => {
      second.close()
      await close()
    }
    return [new DbRateLimiter(t.deps.db, 'test'), new DbRateLimiter(second.db, 'test')] as const
  }
  const rows = () => t!.deps.db.all<{ key: string; count: number }>(sql`SELECT key, count FROM rate_limits ORDER BY key`)

  it('counts one window across instances and reports the wait', async () => {
    const [a, b] = await twoInstances()
    expect(await a.hit('k', 2, 60_000, 0)).toBe(0)
    expect(await b.hit('k', 2, 60_000, 1_000)).toBe(0)
    expect(await a.hit('k', 2, 60_000, 2_000)).toBe(58)
    expect(await b.hit('k', 2, 60_000, 60_000)).toBe(0) // next window
    expect(await a.hit('other', 2, 60_000, 60_000)).toBe(0)
  })

  it('counts concurrent hits atomically (upsert … RETURNING count)', async () => {
    const [a, b] = await twoInstances()
    const waits = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).hit('burst', 25, 60_000, 0)))
    expect(waits.filter((w) => w === 0)).toHaveLength(25)
    expect(waits.filter((w) => w > 0)).toHaveLength(15)
    expect(await rows()).toEqual([{ key: 'test:burst', count: 40 }])
  })

  it('deletes expired counters lazily', async () => {
    const [a] = await twoInstances()
    await a.hit('short', 5, 1_000, 0)
    await a.hit('long', 5, 3_600_000, 0)
    await a.hit('long', 5, 3_600_000, 2_000) // within the cleanup interval: nothing swept yet
    expect(await rows()).toHaveLength(2)
    await a.hit('long', 5, 3_600_000, DB_CLEANUP_INTERVAL_MS)
    expect(await rows()).toEqual([{ key: 'test:long', count: 3 }])
  })

  it('keeps namespaces apart, and stateLimiter picks the store from STATE_STORE', async () => {
    t = await createTestApp({ stateStore: 'db' })
    const auth = stateLimiter(t.deps, 'auth', new RateLimiter())
    expect(auth).toBeInstanceOf(DbRateLimiter)
    expect(stateLimiter(t.deps, 'auth', new RateLimiter())).toBe(auth)
    await auth.hit('login:x', 1, 60_000, 0)
    expect(await stateLimiter(t.deps, 'relay', new RateLimiter()).hit('login:x', 1, 60_000, 0)).toBe(0)
    const mem = new RateLimiter()
    expect(stateLimiter({ ...t.deps, config: { ...t.deps.config, stateStore: 'memory' } }, 'auth', mem)).toBe(mem)
  })

  it('backs the rateLimit() middleware when STATE_STORE=db', async () => {
    t = await createTestApp({ stateStore: 'db', rateLimit: true })
    const deps = t.deps
    const app = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('deps', deps)
        await next()
      })
      .get('/', rateLimit({ name: 'mw', limit: 2, windowMs: 60_000 }), (c) => c.text('ok'))
    app.onError((err, c) => c.text(err.message, err instanceof AppError ? 429 : 500))
    const statuses = [await app.request('/'), await app.request('/'), await app.request('/')].map((r) => r.status)
    expect(statuses).toEqual([200, 200, 429])
    expect(await rows()).toEqual([{ key: 'api:mw:unknown', count: 3 }])
    expect(sharedLimiter.size).toBe(0) // the in-memory limiter was not used
  })
})

describe.each(['memory', 'db'] as const)('password reset limits through a trusted proxy (%s store)', (stateStore) => {
  let t: TestApp | undefined
  afterEach(async () => t?.close())

  it('caps one client IP across many emails even when it spoofs X-Forwarded-For', async () => {
    t = await createTestApp({ rateLimit: true, trustProxy: parseTrustProxy('1'), stateStore })
    const env = { incoming: { socket: { remoteAddress: '::ffff:10.0.0.2' } } }
    const send = (i: number) =>
      t!.app.request(
        '/api/auth/password-reset/request',
        {
          method: 'POST',
          headers: {
            origin: t!.config.appOrigin,
            'content-type': 'application/json',
            // Client-chosen first entry rotates every time; the proxy-appended one does not.
            'x-forwarded-for': `6.6.${i % 250}.${i % 7}, 198.51.100.20`,
          },
          body: JSON.stringify({ email: `user${i}@example.com` }),
        },
        env,
      )
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) statuses.push((await send(i)).status)
    expect(statuses.slice(0, 20).every((s) => s === 202)).toBe(true)
    expect(statuses[20]).toBe(429)
  })

  it('caps reset mail to one account across many IPs', async () => {
    t = await createTestApp({ rateLimit: true, trustProxy: parseTrustProxy('1'), stateStore })
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      const res = await t.app.request(
        '/api/auth/password-reset/request',
        {
          method: 'POST',
          headers: { origin: t.config.appOrigin, 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${i + 1}` },
          body: JSON.stringify({ email: 'victim@example.com' }),
        },
        { incoming: { socket: { remoteAddress: '10.0.0.2' } } },
      )
      statuses.push(res.status)
    }
    expect(statuses.slice(0, 10).every((s) => s === 202)).toBe(true)
    expect(statuses[10]).toBe(429)
  })
})
