import { eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { EntitlementProvider, ResolvedPlan } from '../../platform/hooks'
import { subscriptions } from './schema'

/**
 * Community default (docs/ARCHITECTURE.md §9.2): selfhost => community (no quotas);
 * cloud => the workspace's subscription plan, or free. The ee plugin may replace this via deps.hooks.
 */
export function communityEntitlementProvider(deps: Pick<Deps, 'config' | 'db'>): EntitlementProvider {
  return {
    async resolve(workspaceId) {
      if (deps.config.mode === 'selfhost') return { plan: 'community', source: 'community' }
      return subscriptionPlan(deps, workspaceId)
    },
  }
}

/** Cloud: the workspace's active subscription plan, or free. Canceled subscriptions fall back to free. */
export async function subscriptionPlan(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<ResolvedPlan> {
  const [sub] = await deps.db
    .select({ plan: subscriptions.plan, status: subscriptions.status, seats: subscriptions.seats })
    .from(subscriptions)
    .where(eq(subscriptions.workspaceId, workspaceId))
    .limit(1)
  if (sub && sub.status !== 'canceled') return { plan: sub.plan, source: 'subscription', seats: sub.seats }
  return { plan: 'free', source: 'subscription' }
}
