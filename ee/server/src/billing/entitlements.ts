import { getSubscription, type Deps, type EntitlementProvider, type ResolvedPlan } from '@quillsign/server/plugin-api'
import { eq } from 'drizzle-orm'
import { billingSubscriptions } from './schema'
import { RENEWAL_GRACE_MS } from './status'

const formatDate = (d: Date) => d.toISOString().slice(0, 10)

/**
 * Cloud: a past_due subscription keeps its plan only inside the renewal grace window (security task #88).
 * The community provider grants every non-canceled subscription; this wrapper downgrades past_due workspaces
 * to free once billing_subscriptions.grace_ends_at has passed. Rows without billing state (manual or written
 * before this table existed) get RENEWAL_GRACE_DAYS from their last update. Self-host is passed through.
 */
export function withRenewalGrace(deps: Pick<Deps, 'config' | 'db' | 'clock'>, inner: EntitlementProvider): EntitlementProvider {
  return {
    async resolve(workspaceId): Promise<ResolvedPlan> {
      const resolved = await inner.resolve(workspaceId)
      if (deps.config.mode !== 'cloud' || resolved.source !== 'subscription' || resolved.plan === 'free') return resolved
      const sub = await getSubscription(deps, workspaceId)
      if (sub?.status !== 'past_due') return resolved

      const [state] = await deps.db.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, workspaceId)).limit(1)
      const tracked = state && state.provider === sub.provider && state.providerRef === sub.providerRef
      const graceEndsAt = tracked ? state.graceEndsAt : new Date(sub.updatedAt.getTime() + RENEWAL_GRACE_MS)
      if (graceEndsAt && deps.clock().getTime() < graceEndsAt.getTime()) {
        return { ...resolved, warning: `A payment failed. Update your payment method by ${formatDate(graceEndsAt)} to keep your plan.` }
      }
      return { plan: 'free', source: 'subscription', warning: 'Your subscription payment is overdue. Paid features are paused until the invoice is paid.' }
    },
  }
}
