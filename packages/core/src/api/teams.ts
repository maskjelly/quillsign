import type { Id, IsoDateTime, Sha256Hex, WorkspaceRole } from './common'

// ---- teams (ee, `teams` entitlement; board decision commercial:teams-api, task #59) ----
// Team workspaces have members with roles owner > admin > member > viewer, email invitations with an
// expiring token link, seat counting against the plan, a member envelope-access setting and an
// append-only, hash-chained membership audit trail. Routes live under /api/ee/teams and /api/ee/invitations.

/** Roles an invitation may grant. `owner` is granted only by an owner, through a role change. */
export type InviteRole = Exclude<WorkspaceRole, 'owner'>

/**
 * What `member`s may do with envelopes they did not create (owners and admins always see and change all;
 * viewers always see all, read-only):
 * - edit_all: see and change every envelope of the workspace
 * - view_all: see every envelope, change only their own (default)
 * - own: see and change only their own
 */
export type MemberEnvelopeAccess = 'edit_all' | 'view_all' | 'own'

export interface TeamMember {
  userId: Id
  name: string
  email: string
  role: WorkspaceRole
  joinedAt: IsoDateTime
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired'

export interface TeamInvitation {
  id: Id
  email: string
  role: InviteRole
  status: InvitationStatus
  invitedBy: { userId: Id; name: string } | null
  createdAt: IsoDateTime
  expiresAt: IsoDateTime
  acceptedAt: IsoDateTime | null
}

/** Seats: members + pending invitations count; limit null = unlimited (self-host license seats are instance-wide). */
export interface TeamSeats { used: number; members: number; pendingInvitations: number; limit: number | null }

export interface TeamSettings { memberEnvelopeAccess: MemberEnvelopeAccess }

/** GET /api/ee/teams/:workspaceId. `invitations` is empty unless the caller is owner/admin. */
export interface TeamOverview {
  workspace: { id: Id; name: string; kind: 'personal' | 'team' }
  myRole: WorkspaceRole
  /** False when the workspace's plan lacks `teams`: the overview still reads, mutations return 402. */
  entitled: boolean
  members: TeamMember[]
  invitations: TeamInvitation[]
  seats: TeamSeats
  settings: TeamSettings
}

export interface InviteMemberRequest { email: string; role: InviteRole }
export interface ChangeRoleRequest { role: WorkspaceRole }
export interface UpdateTeamRequest { name?: string; memberEnvelopeAccess?: MemberEnvelopeAccess }

/** GET /api/ee/invitations/:token (public: the token is the credential). */
export interface InvitationPreview {
  workspaceName: string
  invitedByName: string | null
  email: string
  role: InviteRole
  status: InvitationStatus
  expiresAt: IsoDateTime
  /** Whether an account with this email exists: the web app shows "Sign in" vs "Create account". */
  accountExists: boolean
}

export type TeamAuditType =
  | 'team.member_invited' | 'team.invitation_resent' | 'team.invitation_revoked' | 'team.invitation_accepted'
  | 'team.member_role_changed' | 'team.member_removed' | 'team.member_left' | 'team.settings_changed'

export interface TeamAuditEvent {
  seq: number
  type: TeamAuditType
  actor: { userId: Id | null; label: string }
  target: { userId: Id | null; email: string | null }
  data: Record<string, unknown>
  ip: string | null
  userAgent: string | null
  createdAt: IsoDateTime
  hash: Sha256Hex
}

export interface TeamAuditLog { items: TeamAuditEvent[]; chainValid: boolean; headHash: Sha256Hex }
