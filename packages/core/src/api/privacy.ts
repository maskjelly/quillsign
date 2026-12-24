import type { ActorType, EnvelopeStatus, Id, IsoDateTime, RecipientRole, RecipientStatus, Sha256Hex, WorkspaceRole } from './common'

// ---- privacy rights: account export + account deletion (task #113, decision community:privacy-rights) ----

/** Why an account cannot be deleted yet. The UI lists every blocker with what to do about it. */
export type AccountDeletionBlockerCode =
  /** The user is the only owner of a workspace that has other members: transfer ownership or remove them first. */
  | 'sole_owner'
  /** An envelope the user sent is under legal hold: an administrator must release it first. */
  | 'legal_hold'
  /** Self-host: the user is the only instance administrator. */
  | 'last_instance_admin'

export interface AccountDeletionBlocker {
  code: AccountDeletionBlockerCode
  message: string
  workspaceId?: Id
  workspaceName?: string
  /** legal_hold: how many of the user's envelopes are held. */
  count?: number
}

/** GET /api/account/deletion: what deleting the account would do, and whether it is possible now. */
export interface AccountDeletionPreview {
  canDelete: boolean
  blockers: AccountDeletionBlocker[]
  /** Drafts in workspaces nobody else uses: deleted with their files. */
  draftsToDelete: number
  /** Envelopes out for signature in workspaces nobody else uses: voided (signers are told). */
  envelopesToVoid: number
  /** Sent envelopes kept as evidence for the other parties (sender shown as "Deleted user"; audit trail unchanged). */
  envelopesKept: number
  /** Team workspaces the user leaves; their envelopes stay with the team. */
  workspacesToLeave: number
}

/** DELETE /api/account: re-authentication. `email` must be the account's email (typed to confirm). */
export interface DeleteAccountRequest {
  email: string
  password: string
}

// ---- GET /api/account/export (application/json attachment) ----

export interface AccountExportAuditEvent {
  envelopeId: Id
  seq: number
  type: string
  actor: { type: ActorType; id: Id | null; label: string }
  ip: string | null
  userAgent: string | null
  data: Record<string, unknown>
  createdAt: IsoDateTime
  hash: Sha256Hex
}

export interface AccountExportSentEnvelope {
  id: Id
  workspaceId: Id
  title: string
  subject: string | null
  message: string | null
  status: EnvelopeStatus
  createdAt: IsoDateTime
  sentAt: IsoDateTime | null
  completedAt: IsoDateTime | null
  declinedAt: IsoDateTime | null
  voidedAt: IsoDateTime | null
  expiredAt: IsoDateTime | null
  voidReason: string | null
  completedSha256: Sha256Hex | null
  documents: { filename: string; sha256: Sha256Hex; pageCount: number }[]
  recipients: { name: string; email: string; role: RecipientRole; status: RecipientStatus; signedAt: IsoDateTime | null; declinedAt: IsoDateTime | null }[]
}

/** An envelope someone else sent to the user's email: only the user's own part of it. */
export interface AccountExportReceivedEnvelope {
  id: Id
  title: string
  status: EnvelopeStatus
  sender: { name: string; email: string }
  sentAt: IsoDateTime | null
  completedAt: IsoDateTime | null
  completedSha256: Sha256Hex | null
  you: {
    recipientId: Id
    name: string
    email: string
    role: RecipientRole
    status: RecipientStatus
    invitedAt: IsoDateTime | null
    viewedAt: IsoDateTime | null
    signedAt: IsoDateTime | null
    declinedAt: IsoDateTime | null
    declineReason: string | null
    signIp: string | null
    signUserAgent: string | null
  }
}

export interface AccountExport {
  format: 'quillsign.account-export'
  version: 1
  exportedAt: IsoDateTime
  profile: { id: Id; email: string; name: string; emailVerifiedAt: IsoDateTime | null; isInstanceAdmin: boolean; createdAt: IsoDateTime; updatedAt: IsoDateTime }
  workspaces: { id: Id; name: string; kind: 'personal' | 'team'; role: WorkspaceRole; joinedAt: IsoDateTime }[]
  sessions: { createdAt: IsoDateTime; lastSeenAt: IsoDateTime; expiresAt: IsoDateTime; ip: string | null; userAgent: string | null; current: boolean }[]
  apiKeys: { id: Id; workspaceId: Id; name: string; prefix: string; createdAt: IsoDateTime; lastUsedAt: IsoDateTime | null; revokedAt: IsoDateTime | null }[]
  templates: { id: Id; workspaceId: Id; title: string; createdAt: IsoDateTime }[]
  envelopesSent: AccountExportSentEnvelope[]
  envelopesReceived: AccountExportReceivedEnvelope[]
  /** Every event of envelopes the user sent; for received envelopes, only the events the user performed. */
  auditEvents: AccountExportAuditEvent[]
}
