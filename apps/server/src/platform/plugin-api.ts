// The contract between community server code and commercial plugins (ee/server). docs/ARCHITECTURE.md §9.3.
// ee/server imports these types (and the runtime helpers at the end) via '@quillsign/server/plugin-api'. Community code never imports ee/.
import type { Hono } from 'hono'
import type { AppEnv, Deps } from './context'

export type { AppEnv, AuthContext, Deps } from './context'
export type { EntitlementProvider, Hooks, LicenseInfo, ResolvedPlan } from './hooks'
export type { Storage } from './storage/index'
export type { Mailer, MailMessage, MailKind } from './mail/index'

export interface QuillsignPlugin {
  name: string
  /** Drizzle tables owned by the plugin; passed to ensureSchema with the community schema. */
  schema?: Record<string, unknown>
  /** Mount routes under /api/ee/* and/or replace deps.hooks (entitlementProvider, branding). */
  register(app: Hono<AppEnv>, deps: Deps): void | Promise<void>
}

// ---- Runtime helpers the ee plugin may use (added by commercial-ee, task #10/#11) ----
// ee/ may import community code (PRODUCT.md §5.1); it does so only through this file so the surface stays explicit.
export { AppError, notFound, validationFailed } from './errors'
export { createRouter } from './router'
export { parseJson, parseWith } from './validate'
export { sha256HexSync, timingSafeEqual } from './crypto'
export { storageKeys } from './storage/index'
export { assertSameOrigin, requireAuth } from '../modules/auth/middleware'
export { requireSessionAuth } from '../modules/apikeys/middleware'
export {
  assertFeature,
  entitlementsFor,
  entitlementsForRequest,
  getSubscription,
  requireFeature,
  setSubscription,
  toEntitlementsView,
  type SubscriptionInput,
  type WorkspaceEntitlements,
} from '../modules/entitlements/index'
export { subscriptionPlan } from '../modules/entitlements/provider'
/** Read-only use by ee (existence checks, foreign keys of ee tables). Writes go through the owning module. */
export { workspaces } from '../modules/workspaces/schema'
export { users } from '../modules/auth/schema'
