import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AppEnv, Deps } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { RateLimiter, stateLimiter, type RateLimitStore } from '../../platform/ratelimit'
import { createRouter } from '../../platform/router'
import { ipOf } from '../auth/limits'
import { DbRelayStore } from './db-store'
import { parseWriteHash, RELAY_MAX_BYTES, RELAY_MAX_PAIRS_PER_IP, RelayStore, type RelayBackend } from './store'

// "Sign on your phone" relay (task #236), mounted at /api/sign-relay. No account needed (Quick Sign has none),
// so every call is rate-limited per IP and the store caps live pairs (overall and per IP) and resident bytes.
//   POST /api/sign-relay        desktop: { writeHash } → { pairId, readToken, expiresAt }
//   PUT  /api/sign-relay/:id    phone (X-Relay-Write-Token): the encrypted signature PNG (octet-stream, ≤ 256 KB, once)
//   GET  /api/sign-relay/:id    desktop poll (X-Relay-Token: readToken): 204 until ready, then the bytes once
// app.ts leaves this mount out of the API-wide body limit: the PUT is admitted (rate, pair, write token, byte budget)
// before its own 256 KB limit reads anything, so a chunked body is never buffered past 256 KB (task #242).
// With STATE_STORE=db (default on Vercel) pairs and rate-limit counters live in the database, shared by every
// instance (db-store.ts, platform/ratelimit.ts); otherwise in this process's memory.

const MINUTE = 60_000
const SWEEP_MS = MINUTE
const LIMITS = {
  create: { limit: 30, windowMs: 60 * MINUTE },
  put: { limit: 30, windowMs: 60 * MINUTE },
  poll: { limit: 300, windowMs: MINUTE }, // the desktop polls about once a second
} as const

const state = new WeakMap<Deps, { store: RelayBackend; limiter: RateLimitStore }>()

export function relayState(deps: Deps) {
  let s = state.get(deps)
  if (!s) {
    const limits = { maxPairsPerIp: deps.config.rateLimit ? RELAY_MAX_PAIRS_PER_IP : Infinity }
    if (deps.config.stateStore === 'db') {
      // Expired rows are swept lazily on access; no timer (serverless instances freeze between requests).
      s = { store: new DbRelayStore(deps.db, limits), limiter: stateLimiter(deps, 'relay', new RateLimiter()) }
    } else {
      const store = new RelayStore(limits)
      s = { store, limiter: new RateLimiter() }
      // Release expired pairs (and their bytes) without waiting for traffic. unref: never keeps the process alive.
      const timer = setInterval(() => store.sweep(deps.clock().getTime()), SWEEP_MS)
      timer.unref?.()
    }
    state.set(deps, s)
  }
  return s
}

async function limit(c: Context<AppEnv>, name: keyof typeof LIMITS) {
  const deps = c.get('deps')
  if (!deps.config.rateLimit) return
  const { limit, windowMs } = LIMITS[name]
  const wait = await relayState(deps).limiter.hit(`${name}:${ipOf(c)}`, limit, windowMs, deps.clock().getTime())
  if (wait > 0) throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', undefined, { 'Retry-After': String(wait) })
}

const gone = () => new AppError('not_found', 'This phone link has expired. Show a new QR code on your computer.')
const taken = () => new AppError('conflict', 'A signature was already sent for this code.')
const busy = () => new AppError('service_unavailable', 'Phone signing is busy right now. Please try again in a few minutes.')
const tooLarge = () => new AppError('payload_too_large', 'That drawing is too large to send.')
const writeToken = (c: Context<AppEnv>) => c.req.header('x-relay-write-token') ?? ''

/** Runs before any body byte is read: rate limit, live empty pair, write token, room in the byte budget. */
const admitPut: MiddlewareHandler<AppEnv> = async (c, next) => {
  await limit(c, 'put')
  const deps = c.get('deps')
  const { store } = relayState(deps)
  const now = deps.clock().getTime()
  const res = await store.admit(c.req.param('id') ?? '', writeToken(c), now)
  if (res === 'missing') throw gone()
  if (res === 'taken') throw taken()
  const declared = Number(c.req.header('content-length') ?? NaN)
  if (declared > RELAY_MAX_BYTES) throw tooLarge()
  if (!(await store.hasRoom(Number.isFinite(declared) ? declared : RELAY_MAX_BYTES, now))) throw busy()
  await next()
}

export function signRelayRoutes() {
  const r = createRouter()

  r.post('/', async (c) => {
    await limit(c, 'create')
    const body = (await c.req.json().catch(() => null)) as { writeHash?: unknown } | null
    const writeHash = parseWriteHash(body?.writeHash)
    if (!writeHash) throw new AppError('bad_request', 'Expected writeHash: the SHA-256 of the write token, as 64 hex characters.')
    const deps = c.get('deps')
    const pair = await relayState(deps).store.create(deps.clock().getTime(), writeHash, ipOf(c))
    if (pair.status === 'full') throw busy()
    if (pair.status === 'ip_limit') throw new AppError('rate_limited', 'Too many phone codes are open. Use or close one first.', undefined, { 'Retry-After': '60' })
    c.header('Cache-Control', 'no-store')
    return c.json({ pairId: pair.pairId, readToken: pair.readToken, expiresAt: new Date(pair.expiresAt).toISOString() }, 201)
  })

  r.put(
    '/:id',
    admitPut,
    bodyLimit({ maxSize: RELAY_MAX_BYTES, onError: () => { throw tooLarge() } }),
    async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      if (bytes.length > RELAY_MAX_BYTES) throw tooLarge()
      // 12-byte IV + 16-byte GCM tag at least.
      if (bytes.length < 29) throw new AppError('bad_request', 'Expected the encrypted drawing as the request body.')
      const deps = c.get('deps')
      const res = await relayState(deps).store.put(c.req.param('id'), writeToken(c), bytes, deps.clock().getTime())
      if (res === 'missing') throw gone()
      if (res === 'taken') throw taken()
      if (res === 'full') throw busy()
      return c.body(null, 204)
    },
  )
  r.get('/:id', async (c) => {
    await limit(c, 'poll')
    const deps = c.get('deps')
    const res = await relayState(deps).store.take(c.req.param('id'), c.req.header('x-relay-token') ?? '', deps.clock().getTime())
    c.header('Cache-Control', 'no-store')
    if (res.status === 'missing') throw gone()
    if (res.status === 'pending') return c.body(null, 204)
    return c.body(res.ciphertext as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'application/octet-stream' })
  })

  return r
}
