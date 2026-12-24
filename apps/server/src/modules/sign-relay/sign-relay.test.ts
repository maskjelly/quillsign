import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createDb } from '../../platform/db'
import { createTestApp, type TestApp } from '../../testing/index'
import { DbRelayStore } from './db-store'
import { relayState } from './routes'
import { redactPath } from '../../platform/logger'
import { RELAY_MAX_BYTES, RELAY_MAX_PAIRS_PER_IP, RELAY_TTL_MS, RelayStore, sha256 } from './store'

// Task #236: the "Sign on your phone" relay. Create → phone PUT once → desktop GET once; 10-minute TTL; size cap;
// per-IP rate limit; live-pair cap. The HTTP tests run against both stores: in memory (single process) and the
// sign_relay_pairs table (STATE_STORE=db, several instances).

let t: TestApp
afterEach(async () => {
  await t?.close()
})

interface Pair { pairId: string; readToken: string; expiresAt: string }

// The desktop's write token (QR fragment only); the server gets its SHA-256.
const WRITE = 'w'.repeat(22)
const WRITE_HASH = sha256(WRITE).toString('hex')

const create = (app: TestApp, writeHash: unknown = WRITE_HASH) =>
  app.request('/api/sign-relay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writeHash }) })
async function pair(app: TestApp): Promise<Pair> {
  const res = await create(app)
  expect(res.status).toBe(201)
  return (await res.json()) as Pair
}
const put = (app: TestApp, id: string, bytes: Uint8Array | ReadableStream<Uint8Array>, token: string | null = WRITE) =>
  app.request(`/api/sign-relay/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream', ...(token === null ? {} : { 'X-Relay-Write-Token': token }) },
    body: bytes,
    ...(bytes instanceof ReadableStream ? { duplex: 'half' } : {}),
  } as RequestInit)
/** A chunked body (no Content-Length) of `total` bytes; counts what the server actually pulled. */
function chunked(total: number, chunk = 16 * 1024) {
  const read = { bytes: 0 }
  const stream = new ReadableStream<Uint8Array>({
    pull(ctl) {
      if (read.bytes >= total) return ctl.close()
      const n = Math.min(chunk, total - read.bytes)
      read.bytes += n
      ctl.enqueue(blob(n))
    },
  })
  return { stream, read }
}
const poll = (app: TestApp, p: Pair, token = p.readToken) =>
  app.request(`/api/sign-relay/${p.pairId}`, { headers: { 'X-Relay-Token': token } })

const blob = (n: number) => new Uint8Array(n).map((_, i) => i % 251)

const liveSize = async (app: TestApp) => {
  const { store } = relayState(app.deps)
  return store instanceof DbRelayStore ? store.size(app.clock().getTime()) : (store as RelayStore).size
}

describe.each(['memory', 'db'] as const)('sign relay over HTTP (%s store)', (stateStore) => {
  it('creates a pair, accepts one upload, and hands it to the desktop exactly once', async () => {
    t = await createTestApp({ stateStore })
    const p = await pair(t)
    expect(p.pairId).toMatch(/^[\w-]{22}$/)
    expect(p.readToken).not.toBe(p.pairId)
    expect(new Date(p.expiresAt).getTime() - t.clock().getTime()).toBe(RELAY_TTL_MS)

    expect((await poll(t, p)).status).toBe(204)
    const data = blob(4000)
    expect((await put(t, p.pairId, data)).status).toBe(204)
    expect((await put(t, p.pairId, blob(100))).status).toBe(409)

    const got = await poll(t, p)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('application/octet-stream')
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(data)
    // Deleted on read.
    expect((await poll(t, p)).status).toBe(404)
    expect(await liveSize(t)).toBe(0)
  })

  it('needs the read token to poll, and a wrong one does not consume the pair', async () => {
    t = await createTestApp({ stateStore })
    const p = await pair(t)
    await put(t, p.pairId, blob(64))
    expect((await poll(t, p, 'nope')).status).toBe(404)
    expect((await poll(t, p, '')).status).toBe(404)
    expect((await poll(t, p)).status).toBe(200)
  })

  it('expires pairs after 10 minutes', async () => {
    t = await createTestApp({ stateStore })
    const p = await pair(t)
    t.clock.advance(RELAY_TTL_MS - 1)
    expect((await poll(t, p)).status).toBe(204)
    t.clock.advance(1)
    expect((await put(t, p.pairId, blob(64))).status).toBe(404)
    expect((await poll(t, p)).status).toBe(404)
    expect((await put(t, 'unknown', blob(64))).status).toBe(404)
  })

  it('rejects uploads over 256 KB and bodies too small to be ciphertext', async () => {
    t = await createTestApp({ stateStore })
    const p = await pair(t)
    expect((await put(t, p.pairId, blob(RELAY_MAX_BYTES + 1))).status).toBe(413)
    expect((await put(t, p.pairId, blob(10))).status).toBe(400)
    expect((await put(t, p.pairId, blob(RELAY_MAX_BYTES))).status).toBe(204)
  })

  it('rate-limits pair creation per IP', async () => {
    t = await createTestApp({ rateLimit: true, stateStore })
    for (let i = 0; i < 30; i++) {
      // Expire the open pairs now and then so the per-IP live-pair cap is not what stops us.
      if (i % RELAY_MAX_PAIRS_PER_IP === 0) t.clock.advance(RELAY_TTL_MS)
      expect((await create(t)).status).toBe(201)
    }
    const limited = await create(t)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeTruthy()
  })

  it('caps live pairs per IP when rate limiting is on', async () => {
    t = await createTestApp({ rateLimit: true, stateStore })
    for (let i = 0; i < RELAY_MAX_PAIRS_PER_IP; i++) expect((await create(t)).status).toBe(201)
    expect((await create(t)).status).toBe(429)
    t.clock.advance(RELAY_TTL_MS)
    expect((await create(t)).status).toBe(201)
  })

})

describe('in-memory relay store', () => {
  it('caps live pairs and frees expired ones', () => {
    const store = new RelayStore({ maxPairs: 2, ttlMs: 1000 })
    const h = sha256(WRITE)
    expect(store.create(0, h, 'a').status).toBe('ok')
    expect(store.create(10, h, 'a').status).toBe('ok')
    expect(store.create(20, h, 'b').status).toBe('full')
    expect(store.create(1000, h, 'b').status).toBe('ok') // the first expired
    expect(store.size).toBe(2)
  })

  it('caps resident bytes globally and releases them on read and on sweep', () => {
    const store = new RelayStore({ maxTotalBytes: 1000, ttlMs: 1000 })
    const h = sha256(WRITE)
    const a = store.create(0, h, 'x')
    const b = store.create(0, h, 'y')
    const c = store.create(0, h, 'z')
    if (a.status !== 'ok' || b.status !== 'ok' || c.status !== 'ok') throw new Error('create')
    expect(store.put(a.pairId, WRITE, blob(600), 1)).toBe('ok')
    expect(store.put(b.pairId, WRITE, blob(600), 1)).toBe('full')
    expect(store.put(b.pairId, WRITE, blob(400), 1)).toBe('ok')
    expect(store.totalBytes).toBe(1000)
    expect(store.take(a.pairId, a.readToken, 2).status).toBe('ready')
    expect(store.totalBytes).toBe(400)
    store.sweep(1000) // timer path: no request needed
    expect(store.totalBytes).toBe(0)
    expect(store.size).toBe(0)
  })

})

describe.each(['memory', 'db'] as const)('sign relay over HTTP, continued (%s store)', (stateStore) => {
  it('requires a valid writeHash at create', async () => {
    t = await createTestApp({ stateStore })
    expect((await create(t, null)).status).toBe(400)
    expect((await create(t, 'abc')).status).toBe(400)
    expect((await t.request('/api/sign-relay', { method: 'POST' })).status).toBe(400)
  })

  it('needs the write token to upload; the pair id alone is not enough', async () => {
    t = await createTestApp({ stateStore })
    const p = await pair(t)
    expect((await put(t, p.pairId, blob(64), null)).status).toBe(404)
    expect((await put(t, p.pairId, blob(64), 'x'.repeat(22))).status).toBe(404)
    expect((await put(t, p.pairId, blob(64), WRITE_HASH)).status).toBe(404) // the hash itself is not the token
    expect((await poll(t, p)).status).toBe(204) // still pending, not consumed
    expect((await put(t, p.pairId, blob(64))).status).toBe(204)
    expect((await poll(t, p)).status).toBe(200)
  })

  it('stops a chunked upload at 256 KB instead of buffering it under the API-wide limit', async () => {
    t = await createTestApp({ stateStore })
    const p = await pair(t)
    const big = chunked(4 * 1024 * 1024)
    expect((await put(t, p.pairId, big.stream)).status).toBe(413)
    expect(big.read.bytes).toBeLessThanOrEqual(RELAY_MAX_BYTES + 64 * 1024)
    const ok = chunked(1000)
    expect((await put(t, p.pairId, ok.stream)).status).toBe(204)
  })

  it('rejects before reading the body when the pair or token is wrong, or Content-Length is too big', async () => {
    t = await createTestApp({ stateStore })
    const p = await pair(t)
    const s1 = chunked(4 * 1024 * 1024)
    expect((await put(t, 'unknown', s1.stream)).status).toBe(404)
    expect(s1.read.bytes).toBeLessThanOrEqual(64 * 1024)
    const s2 = chunked(4 * 1024 * 1024)
    expect((await put(t, p.pairId, s2.stream, 'wrong')).status).toBe(404)
    expect(s2.read.bytes).toBeLessThanOrEqual(64 * 1024)
    const res = await t.request(`/api/sign-relay/${p.pairId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(RELAY_MAX_BYTES + 1), 'X-Relay-Write-Token': WRITE },
      body: blob(RELAY_MAX_BYTES + 1),
    })
    expect(res.status).toBe(413)
  })

})

describe('database relay store (several instances)', () => {
  const h = sha256(WRITE)
  /** Two stores over two connections to one database file: two server instances. */
  async function twoInstances(limits: ConstructorParameters<typeof DbRelayStore>[1] = {}) {
    t = await createTestApp({ stateStore: 'db' })
    const second = createDb(t.config.databaseUrl)
    const close = t.close
    t.close = async () => {
      second.close()
      await close()
    }
    return [new DbRelayStore(t.deps.db, limits), new DbRelayStore(second.db, limits)] as const
  }

  it('hands a pair made and uploaded on one instance to a poll on another, exactly once', async () => {
    const [a, b] = await twoInstances()
    const p = await a.create(0, h, 'ip')
    if (p.status !== 'ok') throw new Error('create')
    expect(await b.take(p.pairId, p.readToken, 1)).toEqual({ status: 'pending' })
    expect(await b.admit(p.pairId, WRITE, 1)).toBe('ok')
    expect(await b.put(p.pairId, WRITE, blob(500), 1)).toBe('ok')
    expect(await a.put(p.pairId, WRITE, blob(500), 1)).toBe('taken') // one upload, across instances
    expect(await a.take(p.pairId, 'wrong', 2)).toEqual({ status: 'missing' })
    const got = await a.take(p.pairId, p.readToken, 2)
    expect(got.status).toBe('ready')
    if (got.status === 'ready') expect(got.ciphertext).toEqual(blob(500))
    expect(await b.take(p.pairId, p.readToken, 3)).toEqual({ status: 'missing' })
    expect(await a.size(3)).toBe(0)
  })

  it('consumes atomically: of concurrent polls on two instances, exactly one gets the drawing', async () => {
    const [a, b] = await twoInstances()
    for (let round = 0; round < 10; round++) {
      const p = await a.create(0, h, `ip${round}`)
      if (p.status !== 'ok') throw new Error('create')
      await a.put(p.pairId, WRITE, blob(64), 1)
      const res = await Promise.all([a, b, a, b].map((s) => s.take(p.pairId, p.readToken, 2)))
      expect(res.filter((r) => r.status === 'ready')).toHaveLength(1)
      expect(res.filter((r) => r.status === 'missing')).toHaveLength(3)
    }
  })

  it('caps live pairs overall and per IP across instances, and frees expired ones', async () => {
    const [a, b] = await twoInstances({ maxPairs: 3, maxPairsPerIp: 2, ttlMs: 1000 })
    const results = await Promise.all([a, b, a, b].map((s) => s.create(0, h, 'same-ip')))
    expect(results.filter((r) => r.status === 'ok')).toHaveLength(2)
    expect(results.filter((r) => r.status === 'ip_limit')).toHaveLength(2)
    expect((await b.create(10, h, 'other')).status).toBe('ok')
    expect((await a.create(20, h, 'third')).status).toBe('full')
    expect((await a.create(1000, h, 'third')).status).toBe('ok') // the two made at 0 expired
    expect(await b.size(1000)).toBe(2) // 'other' (made at 10) and the new one
  })

  it('caps resident bytes globally (SUM over live rows) and releases them on read and expiry', async () => {
    const [a, b] = await twoInstances({ maxTotalBytes: 1000, ttlMs: 1000 })
    const pairs = await Promise.all([a.create(0, h, 'x'), b.create(0, h, 'y'), a.create(0, h, 'z')])
    const [p1, p2, p3] = pairs.map((p) => {
      if (p.status !== 'ok') throw new Error('create')
      return p
    })
    expect(await a.put(p1!.pairId, WRITE, blob(600), 1)).toBe('ok')
    expect(await b.hasRoom(600, 1)).toBe(false)
    expect(await b.put(p2!.pairId, WRITE, blob(600), 1)).toBe('full')
    expect(await b.put(p2!.pairId, WRITE, blob(400), 1)).toBe('ok')
    expect(await a.liveBytes(1)).toBe(1000)
    expect((await b.take(p1!.pairId, p1!.readToken, 2)).status).toBe('ready')
    expect(await a.liveBytes(2)).toBe(400)
    expect(await a.put(p3!.pairId, WRITE, blob(600), 2)).toBe('ok')
    expect(await a.liveBytes(1000)).toBe(0) // expired rows stop counting before they are swept
    await b.sweep(1000)
    const rows = await t.deps.db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM sign_relay_pairs`)
    expect(rows[0]?.n).toBe(0)
  })

  it('stores only token hashes and an IP hash', async () => {
    const [a] = await twoInstances()
    const p = await a.create(0, h, '203.0.113.9')
    if (p.status !== 'ok') throw new Error('create')
    const rows = await t.deps.db.all<Record<string, unknown>>(sql`SELECT * FROM sign_relay_pairs`)
    const dump = JSON.stringify(rows)
    expect(dump).not.toContain('203.0.113.9')
    expect(dump).not.toContain(p.readToken)
  })
})

describe('sign relay paths', () => {
  it('redacts pair ids from logged paths', () => {
    expect(redactPath('/api/sign-relay/Jx3v0b8m2kQ1yZr7c9wA4g')).toBe('/api/sign-relay/:pair')
    expect(redactPath('/draw/Jx3v0b8m2kQ1yZr7c9wA4g')).toBe('/draw/:pair')
    expect(redactPath('/api/sign-relay')).toBe('/api/sign-relay')
    expect(redactPath('/api/sign/abc/submit')).toBe('/api/sign/:token/submit')
  })
})
