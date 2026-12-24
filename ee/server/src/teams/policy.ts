import type { InviteRole, MemberEnvelopeAccess, WorkspaceRole } from '@quillsign/core'

// The team permissions matrix (task #59). Pure functions: routes ask these, tests pin them down.
//
//                          owner   admin                      member  viewer
//   see members            yes     yes                        yes     yes
//   see invitations/audit  yes     yes                        no      no
//   invite                 any     admin|member|viewer        no      no
//   change role of         anyone  member|viewer -> admin|member|viewer   no  no
//   grant owner            yes     no                         no      no
//   remove                 anyone  member|viewer              no      no
//   leave                  unless last owner, otherwise always
//   team settings          yes     yes                        no      no
// Anyone may lower their own role (e.g. an admin stepping down to member), except the last owner.

export const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 }

export type Verdict = { ok: true } | { ok: false; code: 'forbidden' | 'invalid_state'; message: string }

const OK: Verdict = { ok: true }
const deny = (message: string): Verdict => ({ ok: false, code: 'forbidden', message })
const blocked = (message: string): Verdict => ({ ok: false, code: 'invalid_state', message })

const LAST_OWNER = 'A workspace needs at least one owner. Make someone else an owner first.'

export function isTeamAdmin(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin'
}

export function canInvite(actor: WorkspaceRole, role: InviteRole): Verdict {
  if (!isTeamAdmin(actor)) return deny('Only owners and admins can invite people.')
  if (ROLE_RANK[role] > ROLE_RANK[actor]) return deny('You cannot invite someone with a higher role than yours.')
  return OK
}

export interface MemberRef {
  userId: string
  role: WorkspaceRole
}

export function canChangeRole(actor: MemberRef, target: MemberRef, newRole: WorkspaceRole, ownerCount: number): Verdict {
  if (target.role === newRole) return OK
  const allowed = changeRoleAllowed(actor, target, newRole)
  if (!allowed.ok) return allowed
  if (target.role === 'owner' && ownerCount <= 1) return blocked(LAST_OWNER)
  return OK
}

function changeRoleAllowed(actor: MemberRef, target: MemberRef, newRole: WorkspaceRole): Verdict {
  if (actor.userId === target.userId) {
    // Stepping down is always allowed (subject to the last-owner rule).
    return ROLE_RANK[newRole] < ROLE_RANK[actor.role] ? OK : deny('You cannot raise your own role.')
  }
  if (actor.role === 'owner') return OK
  if (actor.role !== 'admin') return deny('Only owners and admins can change roles.')
  if (target.role === 'owner' || target.role === 'admin') return deny('Only an owner can change the role of an owner or admin.')
  if (newRole === 'owner') return deny('Only an owner can make someone an owner.')
  return OK
}

export function canRemove(actor: MemberRef, target: MemberRef, ownerCount: number): Verdict {
  if (actor.userId === target.userId) return deny('Use "Leave workspace" to remove yourself.')
  if (!isTeamAdmin(actor.role)) return deny('Only owners and admins can remove members.')
  if (actor.role === 'admin' && (target.role === 'owner' || target.role === 'admin')) {
    return deny('Only an owner can remove an owner or admin.')
  }
  if (target.role === 'owner' && ownerCount <= 1) return blocked(LAST_OWNER)
  return OK
}

export function canLeave(role: WorkspaceRole, ownerCount: number): Verdict {
  if (role === 'owner' && ownerCount <= 1) return blocked(LAST_OWNER)
  return OK
}

/** Invitations may be revoked/resent by owners and admins; admins cannot manage admin invitations from owners. */
export function canManageInvitation(actor: WorkspaceRole, inviteRole: InviteRole): Verdict {
  return canInvite(actor, inviteRole)
}

/** The envelopeAccess hook answer for a role under the workspace's member setting. */
export function envelopeAccessForRole(role: WorkspaceRole, setting: MemberEnvelopeAccess): { seeAll: boolean; editAll: boolean } {
  if (isTeamAdmin(role)) return { seeAll: true, editAll: true }
  if (role === 'viewer') return { seeAll: true, editAll: false }
  return { seeAll: setting !== 'own', editAll: setting === 'edit_all' }
}

export const DEFAULT_MEMBER_ENVELOPE_ACCESS: MemberEnvelopeAccess = 'view_all'
