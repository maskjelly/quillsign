import type { FeatureKey } from '@quillsign/core'
import type { Context, MiddlewareHandler } from 'hono'
import type { AppEnv } from '../../platform/context'
import { requireAuth } from '../auth/middleware'
import { assertFeature, entitlementsFor, type WorkspaceEntitlements } from './service'

// Request-scoped entitlement helpers (docs/ARCHITECTURE.md §9.2). The resolution is cached per request
// (keyed on the Hono context) so several gates in one handler cost one provider call.

const cache = new WeakMap<Context<AppEnv>, Map<string, Promise<WorkspaceEntitlements>>>()

/** Entitlements of `workspaceId` (default: the caller's active workspace), cached for this request. */
export function entitlementsForRequest(c: Context<AppEnv>, workspaceId?: string): Promise<WorkspaceEntitlements> {
  const ws = workspaceId ?? requireAuth(c).workspaceId
  let perRequest = cache.get(c)
  if (!perRequest) cache.set(c, (perRequest = new Map()))
  let pending = perRequest.get(ws)
  if (!pending) {
    pending = entitlementsFor(c.get('deps'), ws)
    perRequest.set(ws, pending)
  }
  return pending
}

/**
 * Route gate: signed-in user (CSRF on mutations) whose active workspace has `feature`, else
 * 402 feature_locked { feature, plan, requiredPlan }. Usage: `r.put('/x', requireFeature('branding'), handler)`.
 */
export function requireFeature(feature: FeatureKey): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    requireAuth(c)
    assertFeature(await entitlementsForRequest(c), feature)
    await next()
  }
}
