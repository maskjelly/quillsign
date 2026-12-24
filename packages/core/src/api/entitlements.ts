import type { UserRef } from './auth'
import type { Id, IsoDateTime } from './common'
import type { FeatureKey, LimitKey, PlanDef, PlanId } from '../plans'

// ---- entitlements, API keys, branding (docs/ARCHITECTURE.md §9, §10.7-10.9, §11) ----
export type EntitlementSource = 'community' | 'subscription' | 'license'
export interface Entitlements {
  plan: { id: PlanId; name: string }
  source: EntitlementSource
  features: Record<FeatureKey, boolean>
  limits: Record<LimitKey, number | null>
  usage: { envelopes_per_month: number; templates: number }
  license: { licensee: string; expiresAt: IsoDateTime } | null
  warning: string | null                        // e.g. "License expired on …; running as Community."
}
export interface PlansResponse { items: PlanDef[] }
export interface AssignPlanRequest { plan: PlanId; seats?: number }
export interface ApiKey { id: Id; name: string; prefix: string; createdAt: IsoDateTime; lastUsedAt: IsoDateTime | null; createdBy: UserRef }
export interface CreateApiKeyRequest { name: string }
export interface CreateApiKeyResponse { apiKey: ApiKey; secret: string }
export interface Branding { logoUrl: string | null; accentColor: string | null }
export interface UpdateBrandingRequest { accentColor: string | null }
