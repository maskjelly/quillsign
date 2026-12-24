import {
  AppError,
  createRouter,
  parseJson,
  requireSessionAuth,
  type Deps,
} from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { applySubscriptionEvent } from './sync'
import { BillingSignatureError, type BillingProvider } from './types'

// /api/ee/billing (cloud only, mounted only when a billing provider is configured).
//   POST /checkout  { plan: 'pro'|'team', seats? } -> { url }   (workspace owner/admin, session only)
//   POST /webhook   provider webhook (public; authenticated by the provider signature). Idempotent per event id and
//                   ordered by event time (sync.ts); always 200 for verified events so the provider stops retrying.

const checkoutSchema = z.object({ plan: z.enum(['pro', 'team']), seats: z.number().int().min(1).max(10_000).optional() }).strict()

export function billingRoutes(deps: Deps, provider: BillingProvider) {
  const r = createRouter()

  r.post('/checkout', async (c) => {
    const auth = requireSessionAuth(c)
    if (auth.role !== 'owner' && auth.role !== 'admin') throw new AppError('forbidden', 'Only workspace owners and admins can change the plan.')
    const body = await parseJson(c, checkoutSchema)
    const settings = `${deps.config.appUrl}/settings/billing`
    try {
      return c.json(
        await provider.createCheckout({
          workspaceId: auth.workspaceId,
          plan: body.plan,
          seats: body.seats ?? (body.plan === 'team' ? 2 : 1),
          customerEmail: auth.email,
          successUrl: `${settings}?checkout=success`,
          cancelUrl: `${settings}?checkout=canceled`,
        }),
      )
    } catch (err) {
      deps.log.error('billing checkout failed', { err, provider: provider.name })
      throw new AppError('internal', 'Checkout is unavailable right now. Please try again later.')
    }
  })

  r.post('/webhook', async (c) => {
    const raw = await c.req.text()
    let change
    try {
      change = provider.parseWebhook(raw, c.req.raw.headers)
    } catch (err) {
      if (err instanceof BillingSignatureError) throw new AppError('bad_request', 'Invalid webhook signature.')
      throw err
    }
    if (change) {
      const outcome = await applySubscriptionEvent(deps, change)
      const fields = { workspaceId: change.workspaceId, eventId: change.eventId, providerStatus: change.providerStatus, outcome }
      if (outcome === 'applied') deps.log.info('subscription updated from billing', { ...fields, plan: change.subscription.plan, status: change.subscription.status })
      else if (outcome === 'unknown_workspace') deps.log.warn('billing event for unknown workspace', fields)
      else deps.log.info('billing event not applied', fields)
    }
    return c.json({ received: true })
  })

  return r
}
