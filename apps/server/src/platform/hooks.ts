import type { Branding, EntitlementSource, IsoDateTime, PlanId } from '@quillsign/core'

// Extension points community code calls and the ee plugin may replace (docs/ARCHITECTURE.md §9.3).

export interface LicenseInfo {
  licensee: string
  plan: PlanId
  seats: number | null
  expiresAt: IsoDateTime
}

export interface ResolvedPlan {
  plan: PlanId
  source: EntitlementSource
  license?: LicenseInfo
  /** Shown to admins, e.g. "License expired on …; running as Community." */
  warning?: string
}

/** Decides which plan a workspace is on. Community default lives in modules/entitlements; ee may replace it. */
export interface EntitlementProvider {
  resolve(workspaceId: string): Promise<ResolvedPlan>
}

export interface Hooks {
  entitlementProvider: EntitlementProvider
  /** Branding for signer pages and emails. Default: null (no custom branding). */
  branding(workspaceId: string): Promise<Branding | null>
}
