import type { InviteRole, MemberEnvelopeAccess, TeamMember, WorkspaceRole } from '@quillsign/core'

// Client mirror of ee/server/src/teams/policy.ts, used only to decide which controls to offer.
// The server stays the authority: every mutation is checked again there.

export const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 }

export const ROLE_LABEL: Record<WorkspaceRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }

export const ROLE_HELP: Record<WorkspaceRole, string> = {
  owner: 'Everything, including billing and removing admins.',
  admin: 'Invite and manage members, branding, API keys and webhooks.',
  member: 'Send envelopes and use templates.',
  viewer: 'See envelopes, read-only.',
}

export const ACCESS_OPTIONS: { value: MemberEnvelopeAccess; label: string; description: string }[] = [
  { value: 'view_all', label: 'See all, change their own', description: 'Members see every envelope in the workspace and can change only the ones they created.' },
  { value: 'edit_all', label: 'See and change all', description: 'Members can see and change every envelope in the workspace.' },
  { value: 'own', label: 'Only their own', description: 'Members see and change only envelopes they created. Others are hidden from them.' },
]

export const isTeamAdmin = (role: WorkspaceRole) => role === 'owner' || role === 'admin'

/** Roles `actor` may invite people with (never owner). */
export function invitableRoles(actor: WorkspaceRole): InviteRole[] {
  if (!isTeamAdmin(actor)) return []
  return (['admin', 'member', 'viewer'] as InviteRole[]).filter((r) => ROLE_RANK[r] <= ROLE_RANK[actor])
}

/** Roles that `actor` may set on `target` (includes the target's current role). Empty = read-only. */
export function assignableRoles(actor: { userId: string; role: WorkspaceRole }, target: TeamMember, ownerCount: number): WorkspaceRole[] {
  const all: WorkspaceRole[] = ['owner', 'admin', 'member', 'viewer']
  if (target.role === 'owner' && ownerCount <= 1) return []
  if (actor.userId === target.userId) {
    const lower = all.filter((r) => ROLE_RANK[r] < ROLE_RANK[actor.role])
    return lower.length ? [target.role, ...lower] : []
  }
  if (actor.role === 'owner') return all
  if (actor.role === 'admin' && (target.role === 'member' || target.role === 'viewer')) return ['admin', 'member', 'viewer']
  return []
}

export function canRemove(actor: { userId: string; role: WorkspaceRole }, target: TeamMember, ownerCount: number): boolean {
  if (actor.userId === target.userId || !isTeamAdmin(actor.role)) return false
  if (actor.role === 'admin' && (target.role === 'owner' || target.role === 'admin')) return false
  return !(target.role === 'owner' && ownerCount <= 1)
}

export function canManageInvitation(actor: WorkspaceRole, role: InviteRole): boolean {
  return isTeamAdmin(actor) && ROLE_RANK[role] <= ROLE_RANK[actor]
}
