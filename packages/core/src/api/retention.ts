import type { Id, IsoDateTime, Sha256Hex } from './common'
import type { OrgAuditTrimResult } from './org-audit'

// ---- document retention (task #100) ----
// Community: the plan's retention_days limit (Free: 365) purges the files of finished envelopes
// (completed, declined, voided, expired) that many days after they finished. A tombstone keeps the hashes,
// the audit trail stays, and verify still answers "was signed, files purged".
// Enterprise (ee): workspace retention policies (keep N days, or forever) and legal holds that block
// purge and deletion.

/** Where the effective retention window comes from. */
export type RetentionSource = 'plan' | 'policy'

/** Workspace retention settings as the server applies them (GET /api/retention). */
export interface WorkspaceRetention {
  workspaceId: Id
  /** Days a finished envelope's files are kept; null = kept until someone deletes them. */
  retentionDays: number | null
  source: RetentionSource
  /** The plan's retention_days limit (null = unlimited). A policy can only shorten it. */
  planRetentionDays: number | null
  /** The envelope's sender is emailed this many days before files are purged (0 = no warning). */
  warningDays: number
  /** The workspace may set its own policy (retention_policies entitlement). */
  canSetPolicy: boolean
  /** The workspace may place legal holds (legal_hold entitlement). */
  canPlaceLegalHold: boolean
}

export type EnvelopeRetentionState =
  | 'not_finished' // draft or sent: retention starts when the envelope finishes
  | 'retained' // finished, kept forever under the current rule
  | 'scheduled' // finished, files will be purged at purgeAfter
  | 'held' // under legal hold: never purged or deleted while the hold is active
  | 'purged' // files were purged at purgedAt; the record, hashes and audit trail remain

export type PurgedFileKind = 'original' | 'completed' | 'certificate' | 'signature'

/** One purged file, kept in the tombstone so the hash stays provable. */
export interface PurgedFile {
  kind: PurgedFileKind
  sha256: Sha256Hex
  sizeBytes: number
  /** Original documents: the document id and filename. */
  documentId: Id | null
  filename: string | null
}

export interface LegalHold {
  id: Id
  envelopeId: Id
  reason: string
  placedAt: IsoDateTime
  placedBy: { id: Id | null; label: string }
  releasedAt: IsoDateTime | null
  releasedBy: { id: Id | null; label: string } | null
  releaseReason: string | null
}

/** GET /api/envelopes/:id/retention */
export interface EnvelopeRetention {
  envelopeId: Id
  state: EnvelopeRetentionState
  retentionDays: number | null
  source: RetentionSource
  /** When the files will be purged (state 'scheduled'); never earlier than the date in the warning email. */
  purgeAfter: IsoDateTime | null
  /** When the sender was warned about the purge. */
  warnedAt: IsoDateTime | null
  purgedAt: IsoDateTime | null
  /** Manifest of purged files with their hashes (state 'purged'). */
  purgedFiles: PurgedFile[]
  /** The active legal hold, if any. */
  legalHold: LegalHold | null
}

/** Result of one retention run (POST /api/retention/run, also logged by the background job). */
export interface RetentionRunReport {
  dryRun: boolean
  ranAt: IsoDateTime
  /** Envelopes whose senders were (or, in a dry run, would be) warned. */
  warned: { envelopeId: Id; workspaceId: Id; purgeAfter: IsoDateTime }[]
  /** Envelopes whose files were (or would be) purged. */
  purged: { envelopeId: Id; workspaceId: Id }[]
  /** Envelopes due for purge but skipped because of a legal hold. */
  held: Id[]
  /** Purged envelopes whose stored blobs were deleted on a retry. */
  blobRetries: number
  errors: { envelopeId: Id; message: string }[]
  /** ee: organization audit log events removed by their retention window, per workspace (absent in Community). */
  orgAuditTrimmed?: OrgAuditTrimResult[]
}

// ---- ee: retention policies + legal hold (/api/ee/retention) ----

export type RetentionPolicyMode = 'days' | 'forever'

/** One version of a workspace retention policy. Versions are append-only; the newest one applies. */
export interface RetentionPolicy {
  id: Id
  /** 'plan' = the policy was removed and the plan default applies again. */
  mode: RetentionPolicyMode | 'plan'
  days: number | null
  createdAt: IsoDateTime
  createdBy: { id: Id | null; label: string }
}

/** GET/PUT /api/ee/retention/policy */
export interface RetentionPolicyView {
  /** The active policy (null = plan default). */
  policy: RetentionPolicy | null
  effective: WorkspaceRetention
  /** Every change, newest first. */
  history: RetentionPolicy[]
}

/** PUT /api/ee/retention/policy. mode 'plan' removes the policy. */
export interface UpdateRetentionPolicyRequest {
  mode: RetentionPolicyMode | 'plan'
  /** Required for mode 'days': 1..36500. */
  days?: number
}

/** PUT /api/ee/retention/envelopes/:id/hold */
export interface PlaceLegalHoldRequest {
  reason: string
}

/** DELETE /api/ee/retention/envelopes/:id/hold (body optional) */
export interface ReleaseLegalHoldRequest {
  reason?: string
}

/** GET /api/ee/retention/holds item */
export interface LegalHoldListItem extends LegalHold {
  envelopeTitle: string
}
