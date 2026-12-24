import { createHmac } from 'node:crypto'
import { timingSafeEqual } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { DELETED_POLICY, stripeStatusPolicy } from './status'
import { BillingSignatureError, type BillingProvider, type CheckoutRequest, type PaidPlanId, type SubscriptionChange } from './types'

// Stripe billing provider (cloud). Inert unless every STRIPE_* variable below is set: loadStripeConfig()
// returns null and nothing billing-related is mounted. Uses Stripe's REST API with fetch (no SDK) and
// Stripe's documented webhook signature scheme (Stripe-Signature: t=<unix>,v1=<hex hmac-sha256>).

const envSchema = z.object({
  STRIPE_SECRET_KEY: z.string().startsWith('sk_'),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_'),
  STRIPE_PRICE_PRO: z.string().startsWith('price_'),
  STRIPE_PRICE_TEAM: z.string().startsWith('price_'),
})

export interface StripeConfig {
  secretKey: string
  webhookSecret: string
  prices: Record<PaidPlanId, string>
}

/** null (billing off) unless all four variables are present and well-formed. */
export function loadStripeConfig(env: Record<string, string | undefined> = process.env): StripeConfig | null {
  const parsed = envSchema.safeParse(env)
  if (!parsed.success) return null
  const e = parsed.data
  return { secretKey: e.STRIPE_SECRET_KEY, webhookSecret: e.STRIPE_WEBHOOK_SECRET, prices: { pro: e.STRIPE_PRICE_PRO, team: e.STRIPE_PRICE_TEAM } }
}

const WEBHOOK_TOLERANCE_S = 300

const subscriptionEvent = z.object({
  id: z.string().min(1),
  type: z.string(),
  created: z.number().int().positive(),
  data: z.object({
    object: z.object({
      id: z.string().min(1),
      status: z.string(),
      current_period_end: z.number().optional(),
      metadata: z.record(z.string(), z.string()).optional(),
      items: z.object({ data: z.array(z.object({ price: z.object({ id: z.string() }), quantity: z.number().optional() })) }),
    }),
  }),
})

export function createStripeProvider(config: StripeConfig, fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()): BillingProvider {
  const planByPrice = new Map<string, PaidPlanId>(Object.entries(config.prices).map(([plan, price]) => [price, plan as PaidPlanId]))

  return {
    name: 'stripe',

    async createCheckout(req: CheckoutRequest) {
      const form = new URLSearchParams({
        mode: 'subscription',
        'line_items[0][price]': config.prices[req.plan],
        'line_items[0][quantity]': String(req.plan === 'team' ? Math.max(2, req.seats) : 1),
        customer_email: req.customerEmail,
        client_reference_id: req.workspaceId,
        'subscription_data[metadata][workspace_id]': req.workspaceId,
        success_url: req.successUrl,
        cancel_url: req.cancelUrl,
      })
      const res = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { authorization: `Bearer ${config.secretKey}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: form,
      })
      const body = (await res.json().catch(() => null)) as { url?: string } | null
      if (!res.ok || !body?.url) throw new Error(`Stripe checkout failed with HTTP ${res.status}`)
      return { url: body.url }
    },

    parseWebhook(rawBody: string, headers: Headers): SubscriptionChange | null {
      const header = headers.get('stripe-signature') ?? ''
      const parts = new Map<string, string[]>()
      for (const item of header.split(',')) {
        const [k, v] = item.split('=', 2)
        if (k && v) parts.set(k.trim(), [...(parts.get(k.trim()) ?? []), v.trim()])
      }
      const t = Number(parts.get('t')?.[0])
      const expected = createHmac('sha256', config.webhookSecret).update(`${t}.${rawBody}`).digest('hex')
      if (!Number.isFinite(t) || !(parts.get('v1') ?? []).some((sig) => timingSafeEqual(sig, expected))) {
        throw new BillingSignatureError('Stripe signature mismatch')
      }
      if (Math.abs(now().getTime() / 1000 - t) > WEBHOOK_TOLERANCE_S) throw new BillingSignatureError('Stripe event is too old')

      let event: unknown
      try {
        event = JSON.parse(rawBody)
      } catch {
        return null
      }
      const type = (event as { type?: unknown })?.type
      if (type !== 'customer.subscription.created' && type !== 'customer.subscription.updated' && type !== 'customer.subscription.deleted') return null
      const parsed = subscriptionEvent.safeParse(event)
      if (!parsed.success) return null
      const { id: eventId, created } = parsed.data
      const sub = parsed.data.data.object
      const workspaceId = sub.metadata?.workspace_id
      const item = sub.items.data[0]
      const plan = item ? planByPrice.get(item.price.id) : undefined
      if (!workspaceId || !plan) return null
      const providerStatus = type === 'customer.subscription.deleted' ? 'canceled' : sub.status
      const policy = type === 'customer.subscription.deleted' ? DELETED_POLICY : stripeStatusPolicy(sub.status)
      return {
        workspaceId,
        eventId,
        eventType: type,
        eventCreatedAt: new Date(created * 1000),
        providerStatus,
        policy,
        subscription: {
          plan,
          status: policy.stored,
          seats: item?.quantity ?? null,
          currentPeriodEnd: sub.current_period_end ? new Date(sub.current_period_end * 1000) : null,
          provider: 'stripe',
          providerRef: sub.id,
        },
      }
    },
  }
}
