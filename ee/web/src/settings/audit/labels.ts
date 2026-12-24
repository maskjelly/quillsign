// Human labels for org audit event types (decision commercial:org-audit, ORG_EVENT_TYPES).
// Unknown types fall back to a readable form of the type itself, so new server events never break the log.

const LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.login_failed': 'Sign-in failed',
  'auth.logout': 'Signed out',
  'auth.password_changed': 'Password changed',
  'auth.password_reset': 'Password reset',
  'auth.email_verified': 'Email address confirmed',
  'auth.sso_login': 'Signed in with SSO',
  'auth.sso_login_failed': 'SSO sign-in failed',
  'auth.password_login_blocked': 'Password sign-in blocked (SSO required)',
  'member.invited': 'Member invited',
  'member.invitation_revoked': 'Invitation revoked',
  'member.joined': 'Member joined',
  'member.removed': 'Member removed',
  'member.role_changed': 'Member role changed',
  'api_key.created': 'API key created',
  'api_key.revoked': 'API key revoked',
  'workspace.settings_updated': 'Workspace settings changed',
  'branding.updated': 'Branding changed',
  'sso.config_updated': 'SSO connection changed',
  'sso.domain_verified': 'SSO domain verified',
  'sso.user_provisioned': 'Account created through SSO',
  'retention.policy_updated': 'Retention policy changed',
  'retention.envelope_purged': 'Envelope files deleted (retention)',
  'legal_hold.applied': 'Legal hold placed',
  'legal_hold.released': 'Legal hold released',
  'plan.changed': 'Plan changed',
  'envelope.voided': 'Envelope voided',
  'bulk_send.created': 'Bulk send started',
  'bulk_send.cancelled': 'Bulk send cancelled',
  'audit_log.exported': 'Audit log exported',
  'audit_log.sink_created': 'SIEM destination added',
  'audit_log.sink_updated': 'SIEM destination changed',
  'audit_log.sink_deleted': 'SIEM destination deleted',
  'audit_log.sink_test': 'SIEM test event',
}

const AREAS: Record<string, string> = {
  auth: 'Sign-in',
  member: 'Members',
  api_key: 'API keys',
  workspace: 'Workspace',
  branding: 'Branding',
  sso: 'Single sign-on',
  retention: 'Retention',
  legal_hold: 'Legal hold',
  plan: 'Plan',
  envelope: 'Envelopes',
  bulk_send: 'Bulk send',
  audit_log: 'Audit log',
}

const humanize = (s: string) => {
  const t = s.replace(/[_.]+/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** Known types (used before /event-types loads and in the locked preview). */
export const KNOWN_TYPES: readonly string[] = Object.keys(LABELS).filter((t) => t !== 'audit_log.sink_test')

export const eventLabel = (type: string) => LABELS[type] ?? humanize(type)
export const areaOf = (type: string) => type.split('.')[0] ?? type
export const areaLabel = (area: string) => AREAS[area] ?? humanize(area)

/** Types grouped by area, in first-seen order. */
export function groupTypes(types: readonly string[]): { area: string; label: string; types: string[] }[] {
  const groups = new Map<string, string[]>()
  for (const t of types) {
    const a = areaOf(t)
    groups.set(a, [...(groups.get(a) ?? []), t])
  }
  return [...groups].map(([area, ts]) => ({ area, label: areaLabel(area), types: ts }))
}
