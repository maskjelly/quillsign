import type { AuditEvent } from './audit'
import type { UserRef } from './auth'
import type { Branding } from './entitlements'
import type { Id, IsoDateTime, RecipientRole, Sha256Hex } from './common'

// ---- certificate input (core, used by server completion; docs/ARCHITECTURE.md §6.5, §11) ----
export interface CertificateInput {
  envelope: { id: Id; title: string; createdAt: IsoDateTime; sentAt: IsoDateTime; completedAt: IsoDateTime }
  sender: UserRef
  documents: { filename: string; pageCount: number; sha256: Sha256Hex }[]
  completedSha256: Sha256Hex | null              // null when embedding in the completed PDF itself
  recipients: {
    name: string; email: string; role: RecipientRole; routingOrder: number
    authentication: ('email_link' | 'access_code')[]
    consent: { at: IsoDateTime; disclosureVersion: string; disclosureSha256: Sha256Hex } | null
    viewedAt: IsoDateTime | null; signedAt: IsoDateTime | null; declinedAt: IsoDateTime | null
    ip: string | null; userAgent: string | null
    signaturePng: Uint8Array | null
  }[]
  events: AuditEvent[]
  auditHeadHash: Sha256Hex
  verifyUrl: string                              // `${APP_URL}/verify`
  branding: Branding | null
}
