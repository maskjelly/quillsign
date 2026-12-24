// Response shapes of the instance-admin operations API (/api/admin, task #194). Server-only: no web client yet.

/**
 * Why an envelope whose signers all signed is still not completed:
 * - retry_pending: no live attempt; the completion-retry job (every minute) will try again;
 * - in_progress: an attempt holds the completion lease and has not finished;
 * - gave_up: MAX_COMPLETION_ATTEMPTS used up; needs an operator (see modules/completion/README.md);
 * - integrity_failed: stored bytes or audit history failed verification; needs an operator.
 */
export type StuckReason = 'retry_pending' | 'in_progress' | 'gave_up' | 'integrity_failed'

export interface StuckEnvelope {
  envelopeId: string
  workspaceId: string
  reason: StuckReason
  /** When the last signer signed (ISO 8601). */
  allSignedAt: string
  stuckMinutes: number
  completionAttempts: number
  lastError: string | null
}

export interface StuckEnvelopeReport {
  checkedAt: string
  thresholdMinutes: number
  count: number
  byReason: Record<StuckReason, number>
  /** Up to 50 stuck envelopes, longest stuck first. */
  envelopes: StuckEnvelope[]
  /** Completion attempts started by this check (scheduled check only; GET /api/admin/health never retries). */
  retried: number
}

export interface OrphanBlob {
  key: string
  sizeBytes: number
  modifiedAt: string
}

export interface OrphanSweepReport {
  dryRun: boolean
  ranAt: string
  graceHours: number
  /** False when the storage adapter cannot list its blobs (nothing was swept). */
  supported: boolean
  scanned: number
  /** Orphans found (deleted, or that would be deleted in a dry run). */
  orphanCount: number
  orphanBytes: number
  /** Up to 100 of them. */
  orphans: OrphanBlob[]
  deleted: number
  skipped: {
    /** Younger than the grace period. */
    young: number
    /** A files row (live or purged) names the key. */
    referenced: number
    /** The owning envelope is under legal hold. */
    legalHold: number
    /** Outside the prefixes the sweep owns (e.g. ee branding logos, which the files table does not track). */
    unmanaged: number
  }
  /** Set when the run stopped early (e.g. the legal hold lookup failed); nothing after that point was deleted. */
  aborted: string | null
  errors: { key: string; message: string }[]
}

export interface AdminHealth {
  ok: true
  version: string
  mode: 'selfhost' | 'cloud'
  stuckEnvelopes: StuckEnvelopeReport
  orphanSweep: {
    intervalHours: number
    graceHours: number
    dryRun: boolean
    /** The last sweep this process ran (scheduled or manual); null until one has run. */
    lastRun: OrphanSweepReport | null
  }
}
