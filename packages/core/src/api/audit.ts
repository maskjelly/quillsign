import type { ActorType, EnvelopeStatus, Id, IsoDateTime, Sha256Hex } from './common'

// ---- audit / verify (docs/ARCHITECTURE.md §7, §10.6, §11) ----
export type AuditEventType =
  | 'envelope.created' | 'envelope.sent' | 'recipient.invited' | 'recipient.email_failed' | 'recipient.viewed'
  | 'recipient.consented' | 'recipient.access_code_passed' | 'recipient.access_code_failed' | 'recipient.signed'
  | 'recipient.declined' | 'recipient.reminded' | 'recipient.corrected' | 'envelope.completed'
  | 'envelope.voided' | 'envelope.expired' | 'document.downloaded'
export interface AuditEvent {
  id: Id; seq: number; type: AuditEventType
  actor: { type: ActorType; id: Id | null; label: string }
  ip: string | null; userAgent: string | null
  data: Record<string, unknown>; createdAt: IsoDateTime
  prevHash: Sha256Hex; hash: Sha256Hex
}
export interface AuditTrail { envelopeId: Id; events: AuditEvent[]; chain: { valid: boolean; brokenAtSeq: number | null; headHash: Sha256Hex } }
export interface VerifyRequest { sha256: Sha256Hex }
export type VerifyResult =
  | { match: 'none' }
  | { match: 'original' | 'completed' | 'certificate'; envelopeId: Id; title: string; status: EnvelopeStatus; completedAt: IsoDateTime | null }
