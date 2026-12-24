// Public surface of the entitlements module for other modules and the ee plugin (docs/ARCHITECTURE.md §9.2).
//   const ent = await entitlementsForRequest(c); ent.has('branding'); ent.limit('templates')
//   r.post('/x', requireFeature('teams'), handler)            -> 402 feature_locked
//   await assertCanSend(deps, workspaceId, { signerCount })   -> 402 quota_exceeded (envelope stays draft)
export { entitlementsForRequest, requireFeature } from './middleware'
export {
  assertCanSend,
  assertFeature,
  checkLimit,
  entitlementsFor,
  getSubscription,
  setOverride,
  setSubscription,
  setTemplateCounter,
  toEntitlementsView,
  type SubscriptionInput,
  type UsageKey,
  type WorkspaceEntitlements,
} from './service'
export { communityEntitlementProvider } from './provider'
