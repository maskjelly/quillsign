import { createHmac } from 'node:crypto'
import { getSubscription } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEePlugin } from '../index'
import { billingEvents } from './schema'
import { RENEWAL_GRACE_DAYS } from './status'
import { loadStripeConfig } from './stripe'

const ENV = {
  STRIPE_SECRET_KEY: 'sk_test_123',
  STRIPE_WEBHOOK_SECRET: 'whsec_test',
  STRIPE_PRICE_PRO: 'price_pro',
  STRIPE_PRICE_TEAM: 'price_team',
}
const json = { 'content-type': 'application/json' }

let t: TestApp
afterEach(() => t?.close())

function signed(body: object, at: Date, secret = ENV.STRIPE_WEBHOOK_SECRET) {
  const raw = JSON.stringify(body)
  const ts = Math.floor(at.getTime() / 1000)
  const sig = createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')
  return { method: 'POST', headers: { 'stripe-signature': `t=${ts},v1=${sig}`, ...json }, body: raw }
}

let seq = 0
interface EventOpts {
  id?: string
  created?: number // unix seconds
  status?: string
  sub?: string
  price?: string
  quantity?: number
}
/** A Stripe subscription event; ids and `created` increase with every call unless given. */
const subEvent = (type: string, workspaceId: string, o: EventOpts = {}) => {
  seq++
  return {
    id: o.id ?? `evt_${seq}`,
    type,
    created: o.created ?? 1_790_000_000 + seq,
    data: {
      object: {
        id: o.sub ?? 'sub_stripe_1',
        status: o.status ?? 'active',
        current_period_end: 1798761600,
        metadata: { workspace_id: workspaceId },
        items: { data: [{ price: { id: o.price ?? 'price_team' }, quantity: o.quantity ?? 5 }] },
      },
    },
  }
}

describe('billing adapter', () => {
  it('is inert without keys: no billing routes even in cloud mode', async () => {
    expect(loadStripeConfig({})).toBeNull()
    expect(loadStripeConfig({ ...ENV, STRIPE_SECRET_KEY: '' })).toBeNull()
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
    const u = await seedUser(t.deps)
    const res = await t.request('/api/ee/billing/checkout', { method: 'POST', headers: u.headers(json), body: JSON.stringify({ plan: 'pro' }) })
    expect(res.status).toBe(404)
  })

  it('is off in self-host mode even with keys', async () => {
    t = await createTestApp({ mode: 'selfhost' }, { plugins: [createEePlugin({ env: ENV })] })
    expect((await t.request('/api/ee/billing/webhook', signed({}, t.clock()))).status).toBe(404)
  })

  it('creates a Stripe checkout session (owner only)', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://checkout.stripe.com/c/pay/cs_1' }), { status: 200 }))
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV, fetch: fetchMock as unknown as typeof fetch })] })
    const u = await seedUser(t.deps)
    const res = await t.request('/api/ee/billing/checkout', { method: 'POST', headers: u.headers(json), body: JSON.stringify({ plan: 'team', seats: 4 }) })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_1' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions')
    const form = init.body as URLSearchParams
    expect(form.get('line_items[0][price]')).toBe('price_team')
    expect(form.get('line_items[0][quantity]')).toBe('4')
    expect(form.get('subscription_data[metadata][workspace_id]')).toBe(u.workspaceId)

    const member = await seedUser(t.deps, { role: 'member', workspaceId: u.workspaceId })
    expect((await t.request('/api/ee/billing/checkout', { method: 'POST', headers: member.headers(json), body: JSON.stringify({ plan: 'pro' }) })).status).toBe(403)
  })

  it('syncs subscriptions from signed webhooks and rejects bad or stale signatures', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)

    const bad = await t.request('/api/ee/billing/webhook', signed(subEvent('customer.subscription.created', u.workspaceId), t.clock(), 'whsec_wrong'))
    expect(bad.status).toBe(400)
    const stale = await t.request('/api/ee/billing/webhook', signed(subEvent('customer.subscription.created', u.workspaceId), new Date(t.clock().getTime() - 3600_000)))
    expect(stale.status).toBe(400)
    expect(await getSubscription(t.deps, u.workspaceId)).toBeNull()

    const ok = await t.request('/api/ee/billing/webhook', signed(subEvent('customer.subscription.created', u.workspaceId), t.clock()))
    expect(ok.status).toBe(200)
    expect(await getSubscription(t.deps, u.workspaceId)).toMatchObject({ plan: 'team', seats: 5, status: 'active', provider: 'stripe', providerRef: 'sub_stripe_1' })

    await t.request('/api/ee/billing/webhook', signed(subEvent('customer.subscription.deleted', u.workspaceId), t.clock()))
    expect(await getSubscription(t.deps, u.workspaceId)).toMatchObject({ status: 'canceled' })
    expect((await t.deps.hooks.entitlementProvider.resolve(u.workspaceId)).plan).toBe('free')

    // Verified but irrelevant events are acknowledged and ignored.
    expect((await t.request('/api/ee/billing/webhook', signed({ type: 'invoice.paid', data: {} }, t.clock()))).status).toBe(200)
  })
})

describe('Stripe status → entitlements (security #88)', () => {
  const hook = '/api/ee/billing/webhook'
  const planOf = async (ws: string) => (await t.deps.hooks.entitlementProvider.resolve(ws)).plan

  // The first event a workspace ever receives for a subscription, per Stripe status.
  const firstEventPlan: Record<string, 'team' | 'free'> = {
    active: 'team',
    trialing: 'team',
    incomplete: 'free',
    incomplete_expired: 'free',
    past_due: 'free', // initial access is granted only on active/trialing
    unpaid: 'free',
    paused: 'free',
    canceled: 'free',
    some_future_status: 'free', // unknown statuses fail closed
  }
  for (const [status, plan] of Object.entries(firstEventPlan)) {
    it(`first event with status ${status} → ${plan}`, async () => {
      t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
      const u = await seedUser(t.deps)
      const res = await t.request(hook, signed(subEvent('customer.subscription.created', u.workspaceId, { status }), t.clock()))
      expect(res.status).toBe(200)
      expect(await planOf(u.workspaceId)).toBe(plan)
    })
  }

  it('incomplete never unlocks; payment turns it active', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    await t.request(hook, signed(subEvent('customer.subscription.created', u.workspaceId, { status: 'incomplete' }), t.clock()))
    expect(await planOf(u.workspaceId)).toBe('free')
    await t.request(hook, signed(subEvent('customer.subscription.updated', u.workspaceId, { status: 'active' }), t.clock()))
    expect(await planOf(u.workspaceId)).toBe('team')
  })

  it('a failed renewal keeps the plan only for the grace period', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    const created = Math.floor(t.clock().getTime() / 1000)
    await t.request(hook, signed(subEvent('customer.subscription.created', u.workspaceId, { status: 'active', created: created - 10 }), t.clock()))
    await t.request(hook, signed(subEvent('customer.subscription.updated', u.workspaceId, { status: 'past_due', created }), t.clock()))
    const inGrace = await t.deps.hooks.entitlementProvider.resolve(u.workspaceId)
    expect(inGrace.plan).toBe('team')
    expect(inGrace.warning).toMatch(/payment failed/i)

    // A later past_due retry does not extend the window.
    t.clock.advance((RENEWAL_GRACE_DAYS - 1) * 86_400_000)
    await t.request(hook, signed(subEvent('customer.subscription.updated', u.workspaceId, { status: 'past_due', created: created + 3600 }), t.clock()))
    expect(await planOf(u.workspaceId)).toBe('team')
    t.clock.advance(86_400_000)
    const expired = await t.deps.hooks.entitlementProvider.resolve(u.workspaceId)
    expect(expired.plan).toBe('free')
    expect(expired.warning).toMatch(/overdue/i)

    // Paying the invoice restores the plan.
    await t.request(hook, signed(subEvent('customer.subscription.updated', u.workspaceId, { status: 'active', created: created + 7200 }), t.clock()))
    const restored = await t.deps.hooks.entitlementProvider.resolve(u.workspaceId)
    expect(restored.plan).toBe('team')
    expect(restored.warning).toBeUndefined()
  })

  it('unpaid (retries exhausted) and a trial that fails to convert get no grace', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const a = await seedUser(t.deps)
    await t.request(hook, signed(subEvent('customer.subscription.created', a.workspaceId, { status: 'active', sub: 'sub_a' }), t.clock()))
    await t.request(hook, signed(subEvent('customer.subscription.updated', a.workspaceId, { status: 'unpaid', sub: 'sub_a' }), t.clock()))
    expect(await planOf(a.workspaceId)).toBe('free')

    const b = await seedUser(t.deps)
    await t.request(hook, signed(subEvent('customer.subscription.created', b.workspaceId, { status: 'trialing', sub: 'sub_b' }), t.clock()))
    expect(await planOf(b.workspaceId)).toBe('team')
    await t.request(hook, signed(subEvent('customer.subscription.updated', b.workspaceId, { status: 'past_due', sub: 'sub_b' }), t.clock()))
    expect(await planOf(b.workspaceId)).toBe('free')
  })
})

describe('webhook ordering and idempotency (security #89)', () => {
  const hook = '/api/ee/billing/webhook'
  const planOf = async (ws: string) => (await t.deps.hooks.entitlementProvider.resolve(ws)).plan
  const send = (ev: object) => t.request(hook, signed(ev, t.clock()))

  it('processes each event id once', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    expect((await send(subEvent('customer.subscription.created', u.workspaceId, { id: 'evt_dup', quantity: 5 }))).status).toBe(200)
    // Same id redelivered (even with a newer timestamp and different content): acknowledged, not applied.
    expect((await send(subEvent('customer.subscription.updated', u.workspaceId, { id: 'evt_dup', quantity: 9 }))).status).toBe(200)
    expect(await getSubscription(t.deps, u.workspaceId)).toMatchObject({ seats: 5 })
    const rows = await t.deps.db.select().from(billingEvents).where(eq(billingEvents.id, 'evt_dup'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ outcome: 'applied', subscriptionRef: 'sub_stripe_1', providerStatus: 'active' })
  })

  it('ignores events older than the stored state', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    await send(subEvent('customer.subscription.updated', u.workspaceId, { created: 1_790_000_200, quantity: 7 }))
    await send(subEvent('customer.subscription.updated', u.workspaceId, { created: 1_790_000_100, quantity: 3 }))
    expect(await getSubscription(t.deps, u.workspaceId)).toMatchObject({ seats: 7 })
    const [late] = await t.deps.db.select().from(billingEvents).where(eq(billingEvents.eventCreatedAt, new Date(1_790_000_100_000)))
    expect(late?.outcome).toBe('stale')
  })

  it('a delayed lifecycle event cannot restore a canceled subscription', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    await send(subEvent('customer.subscription.created', u.workspaceId, { created: 1_790_000_100 }))
    await send(subEvent('customer.subscription.deleted', u.workspaceId, { created: 1_790_000_300, status: 'canceled' }))
    expect(await planOf(u.workspaceId)).toBe('free')

    // Older 'active' update delivered late.
    await send(subEvent('customer.subscription.updated', u.workspaceId, { created: 1_790_000_200, status: 'active' }))
    expect(await planOf(u.workspaceId)).toBe('free')
    // Even a later-stamped non-terminal event for an ended Stripe subscription is ignored.
    await send(subEvent('customer.subscription.updated', u.workspaceId, { created: 1_790_000_400, status: 'active' }))
    expect(await planOf(u.workspaceId)).toBe('free')
    expect(await getSubscription(t.deps, u.workspaceId)).toMatchObject({ status: 'canceled' })
  })

  it('same-second events resolve to the later lifecycle status', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    // `updated → active` arrives before `created → incomplete`, both stamped in the same second.
    await send(subEvent('customer.subscription.updated', u.workspaceId, { created: 1_790_000_500, status: 'active' }))
    await send(subEvent('customer.subscription.created', u.workspaceId, { created: 1_790_000_500, status: 'incomplete' }))
    expect(await planOf(u.workspaceId)).toBe('team')
  })

  it('events for another subscription never cancel or downgrade the current one', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    await send(subEvent('customer.subscription.created', u.workspaceId, { sub: 'sub_old', price: 'price_pro', created: 1_790_000_100 }))
    await send(subEvent('customer.subscription.deleted', u.workspaceId, { sub: 'sub_old', price: 'price_pro', status: 'canceled', created: 1_790_000_200 }))
    // Resubscribe: a new paid subscription replaces the ended one.
    await send(subEvent('customer.subscription.created', u.workspaceId, { sub: 'sub_new', created: 1_790_000_300 }))
    expect(await getSubscription(t.deps, u.workspaceId)).toMatchObject({ plan: 'team', status: 'active', providerRef: 'sub_new' })

    // Late or redundant events about sub_old (even newer-stamped) do not touch sub_new.
    await send(subEvent('customer.subscription.deleted', u.workspaceId, { sub: 'sub_old', price: 'price_pro', status: 'canceled', created: 1_790_000_400 }))
    await send(subEvent('customer.subscription.updated', u.workspaceId, { sub: 'sub_other', status: 'past_due', created: 1_790_000_500 }))
    await send(subEvent('customer.subscription.updated', u.workspaceId, { sub: 'sub_other', status: 'incomplete', created: 1_790_000_600 }))
    expect(await getSubscription(t.deps, u.workspaceId)).toMatchObject({ plan: 'team', status: 'active', providerRef: 'sub_new' })
    expect(await planOf(u.workspaceId)).toBe('team')
  })

  it('records events for unknown workspaces without failing', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    expect((await send(subEvent('customer.subscription.created', 'ws_missing', { id: 'evt_ghost' }))).status).toBe(200)
    const [row] = await t.deps.db.select().from(billingEvents).where(eq(billingEvents.id, 'evt_ghost'))
    expect(row?.outcome).toBe('unknown_workspace')
  })

  it('rejects subscription events without an id or created timestamp', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: ENV })] })
    const u = await seedUser(t.deps)
    const { id: _id, ...noId } = subEvent('customer.subscription.created', u.workspaceId)
    const { created: _c, ...noCreated } = subEvent('customer.subscription.created', u.workspaceId)
    expect((await send(noId)).status).toBe(200)
    expect((await send(noCreated)).status).toBe(200)
    expect(await getSubscription(t.deps, u.workspaceId)).toBeNull()
  })
})
