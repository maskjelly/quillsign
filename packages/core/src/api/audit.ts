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
  | 'envelope.legal_hold_placed' | 'envelope.legal_hold_released' // ee legal hold (task #100)
export interface AuditEvent {
  id: Id; seq: number; type: AuditEventType
  actor: { type: ActorType; id: Id | null; label: string }
  ip: string | null; userAgent: string | null
  data: Record<string, unknown>; createdAt: IsoDateTime
  prevHash: Sha256Hex; hash: Sha256Hex
}
export interface AuditTrail { envelopeId: Id; events: AuditEvent[]; chain: { valid: boolean; brokenAtSeq: number | null; headHash: Sha256Hex } }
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
  /** Number of events in the envelope's audit trail. */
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
