// The contract between community server code and commercial plugins (ee/server). docs/ARCHITECTURE.md §9.3.
// ee/server imports these types via '@quillsign/server/plugin-api'. Community code never imports ee/.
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
