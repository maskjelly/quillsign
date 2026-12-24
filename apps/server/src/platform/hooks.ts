import type { Context } from 'hono'
import type { AppEnv } from './context'
import type { Branding, SignerVerificationView, EntitlementSource, FeatureKey, IsoDateTime, PlanId, WorkspaceRole } from '@quillsign/core'
import type { OrgAuditHook } from './org-audit'
import type { Db, Tx } from './db'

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
  /** Seat count (cloud team subscriptions, licenses); scales pooled per-seat limits. */
  seats?: number | null
  /** Feature adjustments on top of the plan (e.g. a license scoped to some features). */
  features?: Partial<Record<FeatureKey, boolean>>
}

/** Decides which plan a workspace is on. Community default lives in modules/entitlements; ee may replace it. */
export interface EntitlementProvider {
  resolve(workspaceId: string): Promise<ResolvedPlan>
}

export interface Hooks {
  entitlementProvider: EntitlementProvider
  /** Branding for signer pages and emails. Default: null (no custom branding). */
  branding(workspaceId: string): Promise<Branding | null>
  /** Organization audit log sink (platform/org-audit.ts). Default: no-op; ee stores and streams events. */
  orgAudit: OrgAuditHook
  /**
   * Which envelopes a `member`/`viewer` may see and change beyond the ones they created (ee teams setting).
   * Owners and admins always see and change all; role limits (viewer = read only) apply on top.
   * Absent (Community) = see and change all.
   */
  envelopeAccess?(input: { workspaceId: string; userId: string; role: WorkspaceRole }): Promise<EnvelopeAccess>
  /**
   * Password sign-in policy (ee SSO "enforce SSO", task #99). Called by auth before password signup, login and
   * reset with the normalized email; a non-null result refuses it with 403 forbidden, details
   * { reason: 'sso_required', ssoStartPath }. Absent (Community) = password sign-in always allowed.
   */
  passwordAuthPolicy?(email: string): Promise<PasswordAuthBlock | null>
  /**
   * Extra signer verification (ee SMS one-time code, task #109). Called by signing/resolve.ts on every signer
   * request for the token's recipient; may read request cookies through `c`. A non-null result with verified=false
   * keeps the signer locked (state 'verification_required', 403 verification_required on actions).
   * Absent (Community) = no extra verification.
   */
  signerVerification?(c: Context<AppEnv>, input: { envelopeId: string; workspaceId: string; recipientId: string }): Promise<SignerVerificationView | null>
  /**
   * Whether the recipient's signing link is gated by an extra verification (ee SMS code, future ID checks),
   * independent of any browser session: true whenever signerVerification would return a non-null view for them.
   * Completion mail (task #129) then sends such recipients only the link, never the PDF as an attachment.
   * Must be implemented by every plugin that sets signerVerification. Absent (Community) = no extra verification.
   */
  recipientVerificationRequired?(input: { envelopeId: string; workspaceId: string; recipientId: string }): Promise<boolean>
  /**
   * Origins allowed to frame the signer page of an embedded signing session (ee embedded signing, docs/EMBEDDING.md).
   * Called only for live tokens with purpose 'embedded'. A non-empty list becomes the page's CSP frame-ancestors
   * and the SignerView's postMessage origins; empty = not framable. Absent (Community) = never framable.
   */
  embeddedFrameOrigins?(input: { tokenId: string; workspaceId: string }): Promise<string[]>
  /**
   * Document retention (ee retention policies + legal hold, task #100; modules/retention). Absent (Community) =
   * the plan's retention_days limit applies and there are no legal holds.
   */
  retention?: RetentionHooks
}

/** The retention window that applies to a workspace's finished envelopes. days null = keep forever. */
export interface RetentionRuleResult { days: number | null; source: 'plan' | 'policy' }

/** An active legal hold as community code sees it. */
export interface LegalHoldInfo {
  id: string
  envelopeId: string
  reason: string
  placedAt: Date
  placedBy: { id: string | null; label: string }
}

export interface RetentionHooks {
  /** Effective rule. `plan` is the community default (the plan's retention_days limit). */
  rule(workspaceId: string, plan: RetentionRuleResult): Promise<RetentionRuleResult>
  /** Active legal holds among `envelopeIds`, read with `db` (pass the transaction to read consistently). */
  legalHolds(db: Db | Tx, envelopeIds: string[]): Promise<Map<string, LegalHoldInfo>>
}

/** Why password sign-in is refused, and where the browser should go instead (an /api/ee/sso/start URL path). */
export interface PasswordAuthBlock { message: string; ssoStartPath: string }

/** seeAll: may read envelopes others created. editAll: may change envelopes others created. */
export interface EnvelopeAccess { seeAll: boolean; editAll: boolean }
