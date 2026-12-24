// The contract between community server code and commercial plugins (ee/server). docs/ARCHITECTURE.md §9.3.
// ee/server imports these types (and the runtime helpers at the end) via '@quillsign/server/plugin-api'. Community code never imports ee/.
import type { Hono } from 'hono'
import type { ApiFragment } from '../modules/openapi/types'
import type { AppEnv, Deps } from './context'

export type { AppEnv, AuthContext, Deps } from './context'
export type { EntitlementProvider, Hooks, LicenseInfo, ResolvedPlan } from './hooks'
export type { Storage } from './storage/index'
export type { Mailer, MailMessage, MailKind } from './mail/index'
export type { ApiFragment, OperationSpec } from '../modules/openapi/types'

export interface QuillsignPlugin {
  name: string
  /** Drizzle tables owned by the plugin; passed to ensureSchema with the community schema. */
  schema?: Record<string, unknown>
  /** Mount routes under /api/ee/* and/or replace deps.hooks (entitlementProvider, branding). */
  register(app: Hono<AppEnv>, deps: Deps): void | Promise<void>
  /** API documentation for the routes register() mounts (modules/openapi; required by its contract test). */
  openapi?: ApiFragment
}

// ---- Runtime helpers the ee plugin may use (added by commercial-ee, task #10/#11) ----
// ee/ may import community code (PRODUCT.md §5.1); it does so only through this file so the surface stays explicit.
export { AppError, notFound, validationFailed } from './errors'
export { createRouter } from './router'
export { parseJson, parseWith } from './validate'
export { bulkHashLimiter, bulkImportAdmission, hashPassword, hashPasswordBulk, sha256HexSync, timingSafeEqual, verifyPassword } from './crypto'
export { storageKeys } from './storage/index'
export {
  ORG_EVENT_TYPES,
  ORG_EVENT_TYPE_RE,
  orgActorFor,
  orgRequestMeta,
  recordOrgEvent,
  recordOrgEventFor,
  type OrgAuditHook,
  type OrgEvent,
  type OrgEventActor,
  type OrgEventInput,
  type OrgEventTarget,
  type OrgEventType,
} from './org-audit'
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
export { memberships, workspaces } from '../modules/workspaces/schema'
export { users } from '../modules/auth/schema'
/** Read-only, for ee analytics (task #98): envelope/recipient state and the append-only audit log. */
export { envelopes, recipients } from '../modules/envelopes/schema'
export { auditEvents } from '../modules/audit/schema'
/** ee teams (task #59): membership authz + writes, session switching, invitation mail and rate limits. */
export { loadEnvelopeFor, requireWorkspaceRole, envelopeAccessFor } from '../modules/auth/middleware'
export type { EnvelopeAccess } from './hooks'
export {
  addMembership,
  getMembershipRole,
  removeMembership,
  type RemovedMembership,
  renameWorkspace,
  roleSatisfies,
  setMembershipRole,
  type WorkspaceNeed,
} from '../modules/workspaces/service'
export { activateWorkspace, authSessionFor } from '../modules/auth/service'
/** Invitation acceptance proves control of the invited address (task #192). */
export { markEmailVerifiedByProof } from '../modules/auth/email-proof'
/** ee SSO (task #204): an IdP-proven mailbox takes over an unverified local account, revoking its credentials. */
export { recoverUnverifiedAccountByProof } from '../modules/auth/email-proof'
export { normalizeEmail } from '../modules/auth/validation'
export { escapeHtml, renderEmail, type EmailContent } from '../modules/notifications/layout'
export { rateLimit } from './ratelimit'
/** ee SSO (task #99): JIT accounts, sessions in the SSO workspace, the session cookie, password sign-in policy. */
export { createExternalUser, issueSession, type ClientMeta, type IssuedSession } from '../modules/auth/service'
export { setSessionCookie } from '../modules/auth/cookies'
export type { PasswordAuthBlock } from './hooks'
/** ee SMS signer verification (task #109): signer token resolution and envelope audit events. */
export { resolveSignerToken, SIGNER_COOKIE, type SignerContext } from '../modules/signing/resolve'
export { markViewed } from '../modules/signing/service'
export { buildSignerView } from '../modules/signing/view'
export { recipientActor, recordEvent, requestMeta, runInTx, userActor, type RequestMeta } from '../modules/audit/service'
export type { SignerVerificationView } from '@quillsign/core'
export type { Db, Tx } from './db'
/** ee bulk send (task #60): a background job and envelopes created from personal templates. */
export { registerJob, registeredJobs, type Job } from './jobs'
export { createEnvelopeFromTemplate, type TemplateInstantiateOptions } from '../modules/templates/instantiate'
export { getTemplateRow, loadTemplateAggregate, type TemplateAggregate, type TemplateRow } from '../modules/templates/load'
/** Who may send (task #170): bulk send refuses an unverified sender up front and words row failures from SendProblem[]. */
export { describeSendProblems, sendBlocked, senderSendProblems } from '../modules/envelopes/eligibility'
export { NO_REQUEST } from '../modules/audit/service'
export { setOverride } from '../modules/entitlements/index'
/** For ee outbound deliveries (org audit SIEM sinks, task #101): the hardened webhook transport and SSRF guard. */
export { checkUrlPolicy, hostOf, resolveSafe, SsrfError, type Resolver, type ResolvedAddress } from '../modules/webhooks/ssrf'
export { createHttpTransport, TransportError, type WebhookRequest, type WebhookResponse, type WebhookTransport } from '../modules/webhooks/transport'
export { signatureHeader } from '../modules/webhooks/signature'
/** ee embedded signing (task #110): embedded-session tokens, recipient delivery, API-key names (read-only). */
export { EMBEDDED_SESSION_MS, issueSigningTokenRow, signLink } from '../modules/signing/tokens'
export { signingTokens } from '../modules/signing/schema'
export { setRecipientDelivery } from '../modules/envelopes/delivery'
export { apiKeys } from '../modules/apikeys/schema'
/** ee retention policies + legal hold (task #100): the hook contract and the workspace retention view. */
export type { LegalHoldInfo, RetentionHooks, RetentionRuleResult } from './hooks'
export { filesPurgedAt, workspaceRetention } from '../modules/retention/service'
export { LegalHoldSchema, WorkspaceRetentionSchema } from '../modules/openapi/paths/retention'
/** Secrets at rest (task #188): ee seals SIEM sink and SSO secrets with the instance key (deps.secrets). */
export {
  isSealed,
  LEGACY_SSO_KEY_ENV,
  LEGACY_SSO_PREVIOUS_KEYS_ENV,
  loadSecretBox,
  openStored,
  SECRET_KEY_ENV,
  SECRET_KEY_MISSING_MESSAGE,
  SECRET_PREVIOUS_KEYS_ENV,
  type LoadSecretBoxOptions,
  type SecretBox,
} from './secret-box'
