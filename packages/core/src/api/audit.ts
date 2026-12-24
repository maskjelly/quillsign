import type { ActorType, EnvelopeStatus, Id, IsoDateTime, Sha256Hex } from './common'

// ---- audit / verify (docs/ARCHITECTURE.md §7, §10.6, §11) ----
export type AuditEventType =
  | 'envelope.created' | 'envelope.sent' | 'recipient.invited' | 'recipient.email_failed' | 'recipient.viewed'
  | 'recipient.consented' | 'recipient.access_code_passed' | 'recipient.access_code_failed' | 'recipient.signed'
  | 'recipient.declined' | 'recipient.reminded' | 'recipient.corrected' | 'envelope.completed'
  | 'envelope.voided' | 'envelope.expired' | 'document.downloaded'
  | 'recipient.embedded_session'       // ee embedded signing: the sender's app authenticated the signer (docs/EMBEDDING.md)
  | 'recipient.sms_sent' | 'recipient.sms_verified' | 'recipient.sms_failed' // ee SMS verification
  | 'envelope.files_purged' // retention purged the stored files; hashes stay (task #100)
  | 'envelope.completion_failed' // completion stopped for good: a document cannot be rendered (task #117)
  | 'envelope.legal_hold_placed' | 'envelope.legal_hold_released' // ee legal hold (task #100)
  | 'document.integrity_failed' // a stored file no longer matched its recorded SHA-256 and was not served (task #195)
  | 'user.deleted' // the sender closed their account; the trail and certificate keep their name as evidence (task #113)
export interface AuditEvent {
  id: Id; seq: number; type: AuditEventType
  actor: { type: ActorType; id: Id | null; label: string }
  ip: string | null; userAgent: string | null
  data: Record<string, unknown>; createdAt: IsoDateTime
  prevHash: Sha256Hex; hash: Sha256Hex
}
/**
 * GET /api/envelopes/:id/audit. The chain is verified against the independently recorded head (task #87).
 */
export interface AuditTrail {
  envelopeId: Id
  events: AuditEvent[]
  chain: {
    /** consistent && complete. */
    valid: boolean
    /** The stored events hash-chain 1..n (no edited, removed or reordered events). */
    consistent: boolean
    /** The history ends exactly at the recorded head (no lost tail). */
    complete: boolean
    /** First bad (or first missing) seq; null when valid. */
    brokenAtSeq: number | null
    /** Hash of the last stored event (the genesis hash when there are none). */
    headHash: Sha256Hex
    /** The independently recorded head; null when the envelope has no events yet. */
    recordedHead: { seq: number; hash: Sha256Hex } | null
  }
}
export interface VerifyRequest { sha256: Sha256Hex }
/**
 * Evidence summary on a verify match (task #167). POST /api/verify is public and unauthenticated, so this holds
 * counts and timestamps only: never names, emails, IPs or event details (those stay on the certificate).
 */
export interface VerifySummary {
  /** When the envelope was sent for signature; null if no send time is recorded. */
  sentAt: IsoDateTime | null
  /** Recipients with the signer role (cc recipients excluded), and how many of them have signed. */
  signers: { total: number; signed: number }
  /**
   * Number of audit events up to and including completion; for an envelope that has not completed, all events so far
   * except document downloads. Stable over time: later downloads (and post-completion events) do not change it.
   */
  auditEvents: number
  /** The audit trail hash-chains and ends at the independently recorded head (AuditTrail.chain.valid). */
  chainValid: boolean
}
export type VerifyResult =
  | { match: 'none' }
  | { match: 'original' | 'completed' | 'certificate'; envelopeId: Id; title: string; status: EnvelopeStatus; completedAt: IsoDateTime | null
      /** Set when retention purged the envelope's files: the hash was signed with us, the file is no longer stored. */
      filesPurgedAt?: IsoDateTime | null
      /** Evidence summary (counts and timestamps only). Optional: older servers omit it. */
      summary?: VerifySummary }
