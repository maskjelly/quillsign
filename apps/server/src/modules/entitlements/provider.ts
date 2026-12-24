import { eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { EntitlementProvider } from '../../platform/hooks'
import { subscriptions } from './schema'

/**
 * Community default (docs/ARCHITECTURE.md §9.2): selfhost => community (no quotas);
 * cloud => the workspace's subscription plan, or free. The ee plugin may replace this via deps.hooks.
 */
export function communityEntitlementProvider(deps: Pick<Deps, 'config' | 'db'>): EntitlementProvider {
  return {
    async resolve(workspaceId) {
      if (deps.config.mode === 'selfhost') return { plan: 'community', source: 'community' }
      const [sub] = await deps.db
        .select({ plan: subscriptions.plan, status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.workspaceId, workspaceId))
        .limit(1)
      if (sub && sub.status !== 'canceled') return { plan: sub.plan, source: 'subscription' }
      return { plan: 'free', source: 'subscription' }
    },
  }
}
