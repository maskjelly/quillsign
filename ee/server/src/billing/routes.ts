import {
  AppError,
  createRouter,
  parseJson,
  requireSessionAuth,
  setSubscription,
  workspaces,
  type Deps,
} from '@quillsign/server/plugin-api'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { BillingSignatureError, type BillingProvider } from './types'

// /api/ee/billing (cloud only, mounted only when a billing provider is configured).
//   POST /checkout  { plan: 'pro'|'team', seats? } -> { url }   (workspace owner/admin, session only)
//   POST /webhook   provider webhook (public; authenticated by the provider signature)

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
      const [ws] = await deps.db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, change.workspaceId)).limit(1)
      if (ws) {
        await setSubscription(deps, change.workspaceId, change.subscription)
        deps.log.info('subscription updated from billing', { workspaceId: change.workspaceId, plan: change.subscription.plan, status: change.subscription.status })
      } else {
        deps.log.warn('billing event for unknown workspace', { workspaceId: change.workspaceId })
      }
    }
    return c.json({ received: true })
  })

  return r
}
