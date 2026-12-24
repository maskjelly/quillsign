import type { OrgAuditTrimResult } from '@quillsign/core'
import type { Context } from 'hono'
import type { AppEnv, AuthContext, Deps } from './context'

// Organization audit log seam (decision commercial:org-audit). Community code and ee features report
// workspace-level admin and security events here; the commercial plugin stores them (hash-chained per
// workspace), serves the query/export API and streams them to SIEM sinks. In Community edition the hook
// is a no-op. Envelope-level audit stays in modules/audit and is unrelated.
//
// Recording is best effort and happens AFTER the action it describes has committed: recordOrgEvent never
// throws and never fails the caller's request (errors are logged).

/**
 * Event type: `<area>.<action>`, lowercase snake case. Known types are listed in ORG_EVENT_TYPES; features
 * may add their own (keep the same shape and add them to the list).
 */
export type OrgEventType = (typeof ORG_EVENT_TYPES)[number] | (string & {})

export const ORG_EVENT_TYPE_RE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/

export const ORG_EVENT_TYPES = [
  // auth (user-level: recorded in every workspace the user belongs to)
  'auth.login',
  'auth.login_failed',
  'auth.logout',
  'auth.password_changed',
  'auth.password_reset',
  'auth.email_verified', // data.method says how it was proven: 'team_invitation' (task #192), 'sso' (task #204)
  'auth.sso_login',
  'auth.sso_login_failed',
  // workspace membership (teams)
  'member.invited',
  'member.invitation_revoked',
  'member.joined',
  'member.removed',
  'member.role_changed',
  // API keys
  'api_key.created',
  'api_key.revoked',
  // settings
  'workspace.settings_updated',
  'branding.updated',
  'sso.config_updated',
  'sso.domain_verified', // ee SSO (task #99)
  'sso.user_provisioned',
  'auth.password_login_blocked',
  'user.deleted', // the account holder closed their account (task #113); recorded in each workspace they belonged to
  'retention.policy_updated',
  'retention.envelope_purged',
  'legal_hold.applied',
  'legal_hold.released',
  'plan.changed',
  // envelopes (only admin-relevant ones; the full envelope trail lives in modules/audit)
  'envelope.voided',
  // stored evidence failed its SHA-256 check and was not served (task #195)
  'file.integrity_failed',
  // ee bulk send (task #60)
  'bulk_send.created',
  'bulk_send.cancelled',
  // the audit log itself
  'audit_log.exported',
  'audit_log.sink_created',
  'audit_log.sink_updated',
  'audit_log.sink_deleted',
  'audit_log.retention_updated',
  'audit_log.purged',
] as const

export type OrgActorType = 'user' | 'api_key' | 'system' | 'anonymous'

export interface OrgEventActor {
  type: OrgActorType
  /** usr_… for users and API keys (the key's creator); null for system/anonymous. */
  userId?: string | null
  apiKeyId?: string | null
  /** Human-readable, e.g. "Ada Lovelace <ada@example.com>". For anonymous actors: the email they claimed. */
  label: string
}

export interface OrgEventTarget {
  /** e.g. 'user', 'api_key', 'envelope', 'workspace', 'sink' */
  type: string
  id: string
  label?: string | null
}

export interface OrgEventInput {
  /**
   * Workspace the event belongs to. null = user-level event (login, password change): recorded in every
   * workspace of `subjectUserId` (or of the user with `subjectEmail`, for failed logins).
   */
  workspaceId: string | null
  type: OrgEventType
  actor: OrgEventActor
  target?: OrgEventTarget | null
  /** Default 'success'. Failed security events (bad password, rejected SSO) use 'failure'. */
  outcome?: 'success' | 'failure'
  /** Small JSON details. Never put secrets, tokens or passwords here. */
  data?: Record<string, unknown>
  ip?: string | null
  userAgent?: string | null
  /** For workspaceId=null events: whose workspaces receive the event. */
  subjectUserId?: string | null
  subjectEmail?: string | null
}

/** What the hook receives: the input plus the time the event happened (deps.clock()). */
export interface OrgEvent extends OrgEventInput {
  occurredAt: Date
}

export interface OrgAuditHook {
  record(event: OrgEvent): Promise<void>
  /**
   * Remove events older than each workspace's audit log retention window (ee). Called by the community
   * retention job (modules/retention/job.ts) on every run; dryRun = report only. Absent = nothing to purge.
   */
  purgeExpired?(opts: { dryRun: boolean }): Promise<OrgAuditTrimResult[]>
}

/** Community default: the organization audit log is a commercial feature, so nothing is stored. */
export const noopOrgAudit: OrgAuditHook = { record: async () => {} }

/** Record an org audit event. Never throws. */
export async function recordOrgEvent(deps: Pick<Deps, 'hooks' | 'clock' | 'log'>, input: OrgEventInput): Promise<void> {
  try {
    await deps.hooks.orgAudit.record({ ...input, occurredAt: deps.clock() })
  } catch (err) {
    deps.log.error('org audit event not recorded', { type: input.type, workspaceId: input.workspaceId, err })
  }
}

/** The actor for an authenticated request (user, or the API key acting as its creator). */
export function orgActorFor(auth: Pick<AuthContext, 'userId' | 'name' | 'email' | 'apiKeyId'>): OrgEventActor {
  return auth.apiKeyId
    ? { type: 'api_key', userId: auth.userId, apiKeyId: auth.apiKeyId, label: `${auth.name} <${auth.email}> (API key)` }
    : { type: 'user', userId: auth.userId, apiKeyId: null, label: `${auth.name} <${auth.email}>` }
}

/** ip + user agent of the request. */
export function orgRequestMeta(c: Context<AppEnv>): { ip: string | null; userAgent: string | null } {
  const ua = c.req.header('user-agent')
  return { ip: c.get('clientIp') ?? null, userAgent: ua ? ua.slice(0, 512) : null }
}

/**
 * Request-aware recordOrgEvent: fills actor (from c.var.auth), ip, user agent and workspaceId (the active
 * workspace) unless given. For anonymous requests pass `actor` explicitly.
 */
export async function recordOrgEventFor(
  c: Context<AppEnv>,
  input: Omit<OrgEventInput, 'workspaceId' | 'actor'> & { workspaceId?: string | null; actor?: OrgEventActor },
): Promise<void> {
  const auth = c.get('auth')
  const actor = input.actor ?? (auth ? orgActorFor(auth) : { type: 'anonymous' as const, label: 'Anonymous' })
  const workspaceId = input.workspaceId === undefined ? (auth?.workspaceId ?? null) : input.workspaceId
  await recordOrgEvent(c.get('deps'), { ...orgRequestMeta(c), ...input, actor, workspaceId })
}
