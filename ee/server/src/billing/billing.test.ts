import { createHmac } from 'node:crypto'
import { getSubscription } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type TestApp } from '@quillsign/server/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEePlugin } from '../index'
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

const subEvent = (type: string, workspaceId: string, price = 'price_team', quantity = 5, status = 'active') => ({
  type,
  data: { object: { id: 'sub_stripe_1', status, current_period_end: 1798761600, metadata: { workspace_id: workspaceId }, items: { data: [{ price: { id: price }, quantity }] } } },
})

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
