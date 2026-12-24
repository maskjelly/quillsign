import type { Id, IsoDateTime, Sha256Hex } from './common'

// ---- organization audit log + SIEM export (ee, `org_audit_log` entitlement; decision commercial:org-audit) ----
// Served by ee/server/src/org-audit under /api/ee/audit-log. Workspace owners and admins only.

export type OrgAuditActorType = 'user' | 'api_key' | 'system' | 'anonymous'
export type OrgAuditOutcome = 'success' | 'failure'

export interface OrgAuditEvent {
  id: Id
  /** Per-workspace sequence number, 1-based, gap-free. */
  seq: number
  /** `<area>.<action>`, e.g. 'auth.login_failed', 'api_key.created' (see OrgAuditEventTypes). */
  type: string
  outcome: OrgAuditOutcome
  actor: { type: OrgAuditActorType; userId: Id | null; apiKeyId: Id | null; label: string }
  target: { type: string; id: Id; label: string | null } | null
  data: Record<string, unknown>
  ip: string | null
  userAgent: string | null
  occurredAt: IsoDateTime
  prevHash: Sha256Hex
  hash: Sha256Hex
}

/**
 * GET /api/ee/audit-log query (all optional). `type` and `actor` accept comma-separated lists;
 * `type` entries ending in '.*' match an area (e.g. 'auth.*'). from/to are ISO datetimes (from inclusive, to exclusive).
 * Results are newest first; pass nextCursor back as `cursor`. limit 1-200, default 50.
 */
export interface OrgAuditQuery {
  type?: string; actor?: string; target?: string; outcome?: OrgAuditOutcome
  from?: IsoDateTime; to?: IsoDateTime; q?: string; cursor?: string; limit?: number
}
export interface OrgAuditList { items: OrgAuditEvent[]; nextCursor: string | null }

/** GET /api/ee/audit-log/event-types: known types for filter pickers. */
export interface OrgAuditEventTypes { types: string[] }

/**
 * GET /api/ee/audit-log/verify: recomputes the workspace hash chain. After a retention purge the chain is
 * verified from the purge anchor (the hash of the last removed event) instead of the genesis hash.
 */
export interface OrgAuditChainStatus {
  valid: boolean
  brokenAtSeq: number | null
  headHash: Sha256Hex
  /** Events that verified (the retained ones). */
  count: number
  /** Events that occurred before this time were removed by retention; null = nothing removed. */
  trimmedBefore: IsoDateTime | null
  /** Seq of the last removed event (0 = nothing removed); retained events start at trimmedThroughSeq + 1. */
  trimmedThroughSeq: number
}

// ---- retention of the audit log itself: GET/PUT /api/ee/audit-log/retention ----

/** How long events are kept. 'default' = the deployment default; 'days' = a custom window; 'forever' = never purge. */
export type OrgAuditRetentionMode = 'default' | 'days' | 'forever'

export interface OrgAuditRetention {
  mode: OrgAuditRetentionMode
  /** Effective window in days; null = kept forever. */
  retentionDays: number | null
  /** The deployment default (cloud: 365 days; self-hosted: forever unless ORG_AUDIT_RETENTION_DAYS is set). */
  defaultDays: number | null
  minDays: number
  maxDays: number
  /** Who changed the setting last (null = never changed). */
  updatedAt: IsoDateTime | null
  updatedBy: { id: Id | null; label: string } | null
  /** Events before this time have been removed; null = nothing removed yet. */
  trimmedBefore: IsoDateTime | null
  trimmedThroughSeq: number
}

/** PUT /api/ee/audit-log/retention. days is required (minDays..maxDays) for mode 'days'. */
export interface UpdateOrgAuditRetentionRequest { mode: OrgAuditRetentionMode; days?: number }

/** One workspace's audit log trim in a retention run (RetentionRunReport.orgAuditTrimmed). */
export interface OrgAuditTrimResult {
  workspaceId: Id
  /** Events removed (or, in a dry run, that would be). */
  events: number
  throughSeq: number
  trimmedBefore: IsoDateTime
}

// ---- SIEM sinks: /api/ee/audit-log/sinks (session only) ----
export type OrgAuditSinkKind = 'https' | 'syslog'
export type OrgAuditSinkFormat = 'json' | 'ndjson'

export interface OrgAuditSink {
  id: Id
  name: string
  kind: OrgAuditSinkKind
  enabled: boolean
  /** https: endpoint URL. */
  url: string | null
  /** https: JSON batch envelope or newline-delimited events. */
  format: OrgAuditSinkFormat | null
  /** https: optional extra header (e.g. Authorization for a SIEM collector); the value is never returned. */
  authHeaderName: string | null
  hasAuthHeaderValue: boolean
  /** https: first 8 chars of the signing secret (the full secret is shown once). */
  secretPrefix: string | null
  /** syslog: TLS host and port (RFC 5425, RFC 5424 messages). */
  host: string | null
  port: number | null
  /** syslog: PEM CA bundle is configured (private CA). */
  hasCaCert: boolean
  /** Last delivered event seq; events after it are pending. */
  cursorSeq: number
  pendingCount: number
  lastDeliveredAt: IsoDateTime | null
  lastError: string | null
  lastErrorAt: IsoDateTime | null
  consecutiveFailures: number
  nextAttemptAt: IsoDateTime | null
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

export interface CreateOrgAuditSinkRequest {
  name: string
  kind: OrgAuditSinkKind
  enabled?: boolean
  url?: string
  format?: OrgAuditSinkFormat
  authHeaderName?: string | null
  authHeaderValue?: string | null
  host?: string
  port?: number
  caCert?: string | null
  /** Start streaming from: 'now' (default, only new events) or 'beginning' (backfill the whole log). */
  startFrom?: 'now' | 'beginning'
}
export type UpdateOrgAuditSinkRequest = Partial<Omit<CreateOrgAuditSinkRequest, 'kind' | 'startFrom'>>

/** POST /sinks (https sinks) and POST /sinks/:id/rotate-secret return the signing secret once. */
export interface OrgAuditSinkWithSecret { sink: OrgAuditSink; secret: string | null }
export interface OrgAuditSinkList { items: OrgAuditSink[] }
/** POST /sinks/:id/test: delivers one synthetic event (not stored, does not move the cursor). */
export interface OrgAuditSinkTestResult { ok: boolean; status: number | null; error: string | null; ms: number }
