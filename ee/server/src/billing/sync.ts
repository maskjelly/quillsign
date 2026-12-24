import { getSubscription, setSubscription, workspaces, type Deps } from '@quillsign/server/plugin-api'
import { and, eq } from 'drizzle-orm'
import { billingEvents, billingSubscriptions } from './schema'
import { RENEWAL_GRACE_MS, stripeStatusPolicy } from './status'
import type { SubscriptionChange } from './types'

// Applies verified billing events to a workspace's subscription (security tasks #88/#89).
//
// Provider webhooks arrive late, out of order and more than once, so an event changes the subscription only if:
//   1. its id has not been processed before (billing_events);
//   2. its Stripe subscription has not ended (canceled / incomplete_expired are terminal in Stripe);
//   3. it is not older than the last event applied to the workspace (ties on the same subscription go to the
//      later lifecycle status, so `active` is never undone by an `incomplete` from the same second);
//   4. it is about the workspace's current subscription, or it starts a paid one (active/trialing) that replaces it.
//      A cancellation or failed payment of some other subscription never touches the current one.
// Everything runs in one write transaction (BEGIN IMMEDIATE), so concurrent deliveries are serialized.

export type ApplyOutcome = 'applied' | 'duplicate' | 'stale' | 'ignored' | 'unknown_workspace'

type Db = Deps['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

export async function applySubscriptionEvent(deps: Pick<Deps, 'db' | 'clock' | 'log'>, change: SubscriptionChange): Promise<ApplyOutcome> {
  return deps.db.transaction(async (tx) => {
    const [seen] = await tx.select({ id: billingEvents.id }).from(billingEvents).where(eq(billingEvents.id, change.eventId)).limit(1)
    if (seen) return 'duplicate'

    const outcome = await decideAndApply(tx, deps, change)
    await tx.insert(billingEvents).values({
      id: change.eventId,
      provider: change.subscription.provider,
      type: change.eventType,
      workspaceId: change.workspaceId,
      subscriptionRef: change.subscription.providerRef,
      providerStatus: change.providerStatus,
      terminal: change.policy.terminal,
      eventCreatedAt: change.eventCreatedAt,
      outcome,
      processedAt: deps.clock(),
    })
    return outcome
  })
}

async function decideAndApply(tx: Tx, deps: Pick<Deps, 'clock'>, change: SubscriptionChange): Promise<Exclude<ApplyOutcome, 'duplicate'>> {
  const { workspaceId, policy, subscription } = change
  const ref = subscription.providerRef
  const at = change.eventCreatedAt.getTime()

  const [ws] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1)
  if (!ws) return 'unknown_workspace'

  // (2) An ended Stripe subscription never comes back; a delayed earlier event must not revive it.
  if (!policy.terminal) {
    const [ended] = await tx
      .select({ id: billingEvents.id })
      .from(billingEvents)
      .where(and(eq(billingEvents.provider, subscription.provider), eq(billingEvents.subscriptionRef, ref), eq(billingEvents.terminal, true)))
      .limit(1)
    if (ended) return 'stale'
  }

  const [state] = await tx.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, workspaceId)).limit(1)
  const txDeps = { db: tx as unknown as Db, clock: deps.clock }
  const current = await getSubscription(txDeps, workspaceId)
  const isCurrent = current?.provider === subscription.provider && current.providerRef === ref

  // (3) Ordering against the last applied event.
  if (state) {
    const last = state.lastEventAt.getTime()
    if (at < last) return 'stale'
    if (at === last && state.providerRef === ref && policy.rank < stripeStatusPolicy(state.providerStatus).rank) return 'stale'
  }

  // (4) Only paid access may start (or switch to) a subscription.
  if (!isCurrent && policy.access !== 'paid') return 'ignored'

  const previousStatus = isCurrent ? (state?.providerRef === ref ? state.providerStatus : current?.status) : undefined
  const graceEndsAt = policy.access === 'grace' ? graceFor(previousStatus, state?.providerRef === ref ? state.graceEndsAt : null, at) : null

  await setSubscription(txDeps, workspaceId, subscription)
  const values = {
    provider: subscription.provider,
    providerRef: ref,
    providerStatus: change.providerStatus,
    lastEventAt: change.eventCreatedAt,
    lastEventId: change.eventId,
    graceEndsAt,
    updatedAt: deps.clock(),
  }
  await tx
    .insert(billingSubscriptions)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({ target: billingSubscriptions.workspaceId, set: values })
  return 'applied'
}

/**
 * Grace window for a past_due event. It opens once, when a paid (active) subscription fails to renew, and is
 * kept (not extended) by further past_due events. Any other path into past_due gets no grace.
 */
function graceFor(previousStatus: string | undefined, existing: Date | null, at: number): Date {
  if (previousStatus === 'past_due' && existing) return existing
  if (previousStatus === 'active') return new Date(at + RENEWAL_GRACE_MS)
  return new Date(at) // already over: past_due never grants without having been paid
}
