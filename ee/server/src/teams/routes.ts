import {
  newId,
  randomToken,
  type AuthSession,
  type InvitationPreview,
  type TeamAuditLog,
  type TeamInvitation,
  type TeamMember,
  type TeamOverview,
} from '@quillsign/core'
import {
  activateWorkspace,
  addMembership,
  AppError,
  assertFeature,
  authSessionFor,
  createRouter,
  entitlementsFor,
  entitlementsForRequest,
  markEmailVerifiedByProof,
  normalizeEmail,
  notFound,
  orgActorFor,
  parseJson,
  parseWith,
  rateLimit,
  recordOrgEventFor,
  removeMembership,
  renameWorkspace,
  requireSessionAuth,
  requireWorkspaceRole,
  setMembershipRole,
  sha256HexSync,
  type AppEnv,
  type AuthContext,
  type Deps,
} from '@quillsign/server/plugin-api'
import { and, eq, isNull } from 'drizzle-orm'
import type { Context } from 'hono'
import type { WorkspaceRole } from '@quillsign/core'
import { appendTeamEvent, readTeamAudit, type TeamEventInput } from './audit'
import { teamInvitationMail } from './mail'
import { canChangeRole, canInvite, canLeave, canManageInvitation, canRemove, isTeamAdmin, ROLE_RANK, type Verdict } from './policy'
import { teamInvitations, teamMemberRemovals } from './schema'
import {
  countOwners,
  findPendingInvitation,
  findUserByEmail,
  getInvitation,
  getInvitationByTokenHash,
  getMember,
  getMemberEnvelopeAccess,
  getWorkspace,
  INVITATION_TTL_MS,
  invitationStatus,
  listInvitations,
  listMembers,
  seatUsage,
  setMemberEnvelopeAccess,
  toInvitation,
  type DbLike,
} from './service'
import { auditQuerySchema, changeRoleSchema, emptySchema, inviteSchema, tokenBodySchema, updateTeamSchema } from './validation'

// Teams API (task #59, decision commercial:teams-api).
//
// /api/ee/teams/:workspaceId                       GET overview (any member) | PATCH settings (owner/admin)
// /api/ee/teams/:workspaceId/invitations           GET list | POST invite (owner/admin)
// /api/ee/teams/:workspaceId/invitations/:id       DELETE revoke | POST …/resend
// /api/ee/teams/:workspaceId/members/:userId       PATCH role | DELETE remove
// /api/ee/teams/:workspaceId/leave                 POST (any member but the last owner)
// /api/ee/teams/:workspaceId/audit                 GET membership audit trail (owner/admin)
// /api/ee/invitations/preview | /accept            POST { token } (preview is public; accept needs a session)
//
// Authz: requireWorkspaceRole (non-members get 404). Mutations are session-only (API keys get 403).
// Granting access (invite, resend, accept, raising a role, settings) needs the workspace's `teams`
// entitlement (402 feature_locked); taking access away (remove, leave, revoke, lowering a role) never does,
// so a downgraded workspace can always be cleaned up.

type Ctx = Context<AppEnv>

function assertVerdict(v: Verdict): void {
  if (!v.ok) throw new AppError(v.code, v.message)
}

function requestMeta(c: Ctx): Pick<TeamEventInput, 'ip' | 'userAgent'> {
  const ua = c.req.header('user-agent')
  return { ip: c.get('clientIp') ?? null, userAgent: ua ? ua.slice(0, 512) : null }
}

const actorOf = (auth: AuthContext) => ({ userId: auth.userId, label: `${auth.name} <${auth.email}>` })

async function requireTeams(c: Ctx, workspaceId: string) {
  const ent = await entitlementsForRequest(c, workspaceId)
  assertFeature(ent, 'teams')
  return ent
}

async function requireTeamWorkspace(deps: Deps, workspaceId: string) {
  const ws = await getWorkspace(deps.db, workspaceId)
  if (!ws) throw notFound('Workspace not found.')
  if (ws.kind !== 'team') {
    throw new AppError('invalid_state', 'Personal workspaces cannot have other members. Create a team workspace to invite people.')
  }
  return ws
}

function seatsExceeded(limit: number, used: number): AppError {
  return new AppError(
    'quota_exceeded',
    `This workspace uses all ${limit} of its seats. Add seats to the plan or remove a member or pending invitation first.`,
    { key: 'seats', limit, used },
  )
}

/** After a write, the workspace must still have an owner; throwing inside the transaction rolls it back. */
async function assertHasOwner(tx: DbLike, workspaceId: string) {
  if ((await countOwners(tx, workspaceId)) < 1) {
    throw new AppError('invalid_state', 'A workspace needs at least one owner. Make someone else an owner first.')
  }
}

// Invitation sending: per inviter, so one account cannot mass-mail through the product.
const inviteLimit = rateLimit({ name: 'team-invite', limit: 50, windowMs: 3_600_000, key: (c) => c.get('auth')?.userId ?? c.get('clientIp') ?? 'unknown' })

export function teamsRoutes(deps: Deps) {
  const r = createRouter()

  async function sendInvitation(workspaceName: string, inviterName: string, row: { email: string; role: TeamInvitation['role'] }, token: string, expiresAt: Date) {
    try {
      await deps.mailer.send(
        teamInvitationMail(deps.config, { to: row.email, workspaceName, inviterName, role: row.role, token, expiresAt }),
      )
      return true
    } catch (err) {
      deps.log.error('team invitation email failed', { err })
      return false
    }
  }

  // ---- overview + settings ----

  async function overview(c: Ctx, workspaceId: string, role: WorkspaceRole): Promise<TeamOverview> {
    const ws = await getWorkspace(deps.db, workspaceId)
    if (!ws) throw notFound('Workspace not found.')
    const now = deps.clock()
    const ent = await entitlementsForRequest(c, workspaceId)
    return {
      workspace: ws,
      myRole: role,
      entitled: ent.has('teams'),
      members: await listMembers(deps.db, workspaceId),
      invitations: isTeamAdmin(role) ? (await listInvitations(deps.db, workspaceId, now)).filter((i) => i.status === 'pending') : [],
      seats: await seatUsage(deps.db, ent, now),
      settings: { memberEnvelopeAccess: await getMemberEnvelopeAccess(deps.db, workspaceId) },
    }
  }

  r.get('/:workspaceId', async (c) => {
    const workspaceId = c.req.param('workspaceId')
    const { role } = await requireWorkspaceRole(c, workspaceId, 'read')
    return c.json<TeamOverview>(await overview(c, workspaceId, role))
  })

  r.patch('/:workspaceId', async (c) => {
    const auth = requireSessionAuth(c)
    const workspaceId = c.req.param('workspaceId')
    const { role } = await requireWorkspaceRole(c, workspaceId, 'admin')
    const body = await parseJson(c, updateTeamSchema)
    await requireTeamWorkspace(deps, workspaceId)
    await requireTeams(c, workspaceId)
    const now = deps.clock()
    const before = await getMemberEnvelopeAccess(deps.db, workspaceId)
    const ws = await getWorkspace(deps.db, workspaceId)
    await deps.db.transaction(async (tx) => {
      if (body.name !== undefined) await renameWorkspace(tx, { workspaceId, name: body.name, now })
      if (body.memberEnvelopeAccess !== undefined) await setMemberEnvelopeAccess(tx, workspaceId, body.memberEnvelopeAccess, now)
      await appendTeamEvent(tx, {
        workspaceId,
        type: 'team.settings_changed',
        actor: actorOf(auth),
        data: {
          ...(body.name !== undefined ? { name: { from: ws?.name ?? null, to: body.name } } : {}),
          ...(body.memberEnvelopeAccess !== undefined ? { memberEnvelopeAccess: { from: before, to: body.memberEnvelopeAccess } } : {}),
        },
        ...requestMeta(c),
        at: now,
      })
    })
    await recordOrgEventFor(c, {
      workspaceId,
      type: 'workspace.settings_updated',
      target: { type: 'workspace', id: workspaceId, label: body.name ?? ws?.name ?? null },
      data: { fields: Object.keys(body) },
    })
    return c.json<TeamOverview>(await overview(c, workspaceId, role))
  })

  // ---- invitations ----

  r.get('/:workspaceId/invitations', async (c) => {
    const workspaceId = c.req.param('workspaceId')
    await requireWorkspaceRole(c, workspaceId, 'admin')
    return c.json({ items: await listInvitations(deps.db, workspaceId, deps.clock()) })
  })

  r.post('/:workspaceId/invitations', inviteLimit, async (c) => {
    const auth = requireSessionAuth(c)
    const workspaceId = c.req.param('workspaceId')
    const { role: actorRole } = await requireWorkspaceRole(c, workspaceId, 'admin')
    const body = await parseJson(c, inviteSchema)
    assertVerdict(canInvite(actorRole, body.role))
    const ws = await requireTeamWorkspace(deps, workspaceId)
    const ent = await requireTeams(c, workspaceId)
    const now = deps.clock()

    const existing = await findUserByEmail(deps.db, body.email)
    if (existing && (await getMember(deps.db, workspaceId, existing.id))) {
      throw new AppError('conflict', `${body.email} is already a member of this workspace.`)
    }
    if (await findPendingInvitation(deps.db, workspaceId, body.email, now)) {
      throw new AppError('conflict', `${body.email} already has a pending invitation. Resend it instead.`)
    }

    const token = randomToken()
    const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
    const id = await deps.db.transaction(async (tx) => {
      // Seats are counted inside the transaction so two concurrent invites cannot both take the last seat.
      const seats = await seatUsage(tx, ent, now)
      if (seats.limit !== null && seats.used + 1 > seats.limit) throw seatsExceeded(seats.limit, seats.used)
      const [row] = await tx
        .insert(teamInvitations)
        .values({ id: newId('inv'), workspaceId, email: body.email, role: body.role, tokenHash: sha256HexSync(token), invitedBy: auth.userId, createdAt: now, expiresAt })
        .returning({ id: teamInvitations.id })
      await appendTeamEvent(tx, {
        workspaceId,
        type: 'team.member_invited',
        actor: actorOf(auth),
        target: { userId: existing?.id ?? null, email: body.email },
        data: { invitationId: row!.id, role: body.role, expiresAt: expiresAt.toISOString() },
        ...requestMeta(c),
        at: now,
      })
      return row!.id
    })
    const emailSent = await sendInvitation(ws.name, auth.name, body, token, expiresAt)
    await recordOrgEventFor(c, {
      workspaceId,
      type: 'member.invited',
      target: { type: 'user', id: existing?.id ?? body.email, label: body.email },
      data: { role: body.role, invitationId: id },
    })
    const inv = await getInvitation(deps.db, workspaceId, id)
    return c.json<TeamInvitation & { emailSent: boolean }>({ ...toInvitation(inv!, auth.name, now), emailSent }, 201)
  })

  r.post('/:workspaceId/invitations/:invitationId/resend', inviteLimit, async (c) => {
    const auth = requireSessionAuth(c)
    const workspaceId = c.req.param('workspaceId')
    const { role: actorRole } = await requireWorkspaceRole(c, workspaceId, 'admin')
    await parseJson(c, emptySchema)
    const inv = await getInvitation(deps.db, workspaceId, c.req.param('invitationId'))
    if (!inv) throw notFound('Invitation not found.')
    assertVerdict(canManageInvitation(actorRole, inv.role))
    const ws = await requireTeamWorkspace(deps, workspaceId)
    const ent = await requireTeams(c, workspaceId)
    const now = deps.clock()
    const status = invitationStatus(inv, now)
    if (status === 'accepted' || status === 'revoked') throw new AppError('invalid_state', `This invitation was already ${status}.`)

    const token = randomToken()
    const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
    await deps.db.transaction(async (tx) => {
      if (status === 'expired') {
        // An expired invitation holds no seat; reviving it needs one.
        const seats = await seatUsage(tx, ent, now)
        if (seats.limit !== null && seats.used + 1 > seats.limit) throw seatsExceeded(seats.limit, seats.used)
      }
      // Rotating the token invalidates the previous link.
      const res = await tx
        .update(teamInvitations)
        .set({ tokenHash: sha256HexSync(token), expiresAt })
        .where(and(eq(teamInvitations.id, inv.id), isNull(teamInvitations.acceptedAt), isNull(teamInvitations.revokedAt)))
        .returning({ id: teamInvitations.id })
      if (!res.length) throw new AppError('conflict', 'This invitation changed meanwhile. Reload and try again.')
      await appendTeamEvent(tx, {
        workspaceId,
        type: 'team.invitation_resent',
        actor: actorOf(auth),
        target: { email: inv.email },
        data: { invitationId: inv.id, expiresAt: expiresAt.toISOString() },
        ...requestMeta(c),
        at: now,
      })
    })
    const emailSent = await sendInvitation(ws.name, auth.name, inv, token, expiresAt)
    const updated = await getInvitation(deps.db, workspaceId, inv.id)
    return c.json<TeamInvitation & { emailSent: boolean }>({ ...toInvitation(updated!, auth.name, now), emailSent })
  })

  r.delete('/:workspaceId/invitations/:invitationId', async (c) => {
    const auth = requireSessionAuth(c)
    const workspaceId = c.req.param('workspaceId')
    const { role: actorRole } = await requireWorkspaceRole(c, workspaceId, 'admin')
    const inv = await getInvitation(deps.db, workspaceId, c.req.param('invitationId'))
    if (!inv) throw notFound('Invitation not found.')
    assertVerdict(canManageInvitation(actorRole, inv.role))
    const now = deps.clock()
    if (invitationStatus(inv, now) === 'accepted') throw new AppError('invalid_state', 'This invitation was already accepted. Remove the member instead.')
    if (inv.revokedAt) return c.body(null, 204)
    await deps.db.transaction(async (tx) => {
      await tx.update(teamInvitations).set({ revokedAt: now }).where(and(eq(teamInvitations.id, inv.id), isNull(teamInvitations.acceptedAt)))
      await appendTeamEvent(tx, {
        workspaceId,
        type: 'team.invitation_revoked',
        actor: actorOf(auth),
        target: { email: inv.email },
        data: { invitationId: inv.id, role: inv.role },
        ...requestMeta(c),
        at: now,
      })
    })
    await recordOrgEventFor(c, {
      workspaceId,
      type: 'member.invitation_revoked',
      target: { type: 'user', id: inv.email, label: inv.email },
      data: { invitationId: inv.id },
    })
    return c.body(null, 204)
  })

  // ---- members ----

  r.patch('/:workspaceId/members/:userId', async (c) => {
    const auth = requireSessionAuth(c)
    const workspaceId = c.req.param('workspaceId')
    const { role: actorRole } = await requireWorkspaceRole(c, workspaceId, 'read')
    const { role: newRole } = await parseJson(c, changeRoleSchema)
    const target = await getMember(deps.db, workspaceId, c.req.param('userId'))
    if (!target) throw notFound('Member not found.')
    if (target.role === newRole) return c.json<TeamMember>(target)
    assertVerdict(canChangeRole({ userId: auth.userId, role: actorRole }, target, newRole, await countOwners(deps.db, workspaceId)))
    // Raising someone's access is a Team feature; lowering it always works.
    if (ROLE_RANK[newRole] > ROLE_RANK[target.role]) await requireTeams(c, workspaceId)
    const now = deps.clock()
    await deps.db.transaction(async (tx) => {
      if (!(await setMembershipRole(tx, { workspaceId, userId: target.userId, role: newRole }))) throw notFound('Member not found.')
      await assertHasOwner(tx, workspaceId)
      await appendTeamEvent(tx, {
        workspaceId,
        type: 'team.member_role_changed',
        actor: actorOf(auth),
        target: { userId: target.userId, email: target.email },
        data: { from: target.role, to: newRole },
        ...requestMeta(c),
        at: now,
      })
    })
    await recordOrgEventFor(c, {
      workspaceId,
      type: 'member.role_changed',
      target: { type: 'user', id: target.userId, label: target.email },
      data: { from: target.role, to: newRole },
    })
    return c.json<TeamMember>({ ...target, role: newRole })
  })

  r.delete('/:workspaceId/members/:userId', async (c) => {
    const auth = requireSessionAuth(c)
    const workspaceId = c.req.param('workspaceId')
    const { role: actorRole } = await requireWorkspaceRole(c, workspaceId, 'read')
    const target = await getMember(deps.db, workspaceId, c.req.param('userId'))
    if (!target) throw notFound('Member not found.')
    assertVerdict(canRemove({ userId: auth.userId, role: actorRole }, target, await countOwners(deps.db, workspaceId)))
    await removeMember(c, auth, workspaceId, target, 'team.member_removed')
    return c.body(null, 204)
  })

  r.post('/:workspaceId/leave', async (c) => {
    const auth = requireSessionAuth(c)
    const workspaceId = c.req.param('workspaceId')
    const { role } = await requireWorkspaceRole(c, workspaceId, 'read')
    await parseJson(c, emptySchema)
    const ws = await getWorkspace(deps.db, workspaceId)
    if (ws?.kind === 'personal') throw new AppError('invalid_state', 'You cannot leave your personal workspace.')
    assertVerdict(canLeave(role, await countOwners(deps.db, workspaceId)))
    const me = await getMember(deps.db, workspaceId, auth.userId)
    if (!me) throw notFound('Workspace not found.')
    await removeMember(c, auth, workspaceId, me, 'team.member_left')
    // The leaver's sessions that had this workspace active now point at their personal workspace
    // (removeMembership); the web app reloads GET /api/auth/me.
    return c.body(null, 204)
  })

  async function removeMember(c: Ctx, auth: AuthContext, workspaceId: string, target: TeamMember, type: 'team.member_removed' | 'team.member_left') {
    const now = deps.clock()
    // removeMembership also revokes the member's API keys bound to this workspace and moves their sessions
    // that had it active to their personal workspace (task #191).
    const removed = await deps.db.transaction(async (tx) => {
      const res = await removeMembership(tx, { workspaceId, userId: target.userId, now })
      if (!res) throw notFound('Member not found.')
      await assertHasOwner(tx, workspaceId)
      if (type === 'team.member_removed') {
        // Explicit removal sticks: SSO JIT provisioning will not re-admit them until they accept an invitation (#209).
        await tx
          .insert(teamMemberRemovals)
          .values({ workspaceId, userId: target.userId, removedBy: auth.userId, removedAt: now })
          .onConflictDoUpdate({ target: [teamMemberRemovals.workspaceId, teamMemberRemovals.userId], set: { removedBy: auth.userId, removedAt: now } })
      }
      await appendTeamEvent(tx, {
        workspaceId,
        type,
        actor: actorOf(auth),
        target: { userId: target.userId, email: target.email },
        data: {
          role: target.role,
          ...(res.revokedApiKeys.length ? { revokedApiKeys: res.revokedApiKeys.map((k) => ({ id: k.id, prefix: k.prefix })) } : {}),
        },
        ...requestMeta(c),
        at: now,
      })
      return res
    })
    await recordOrgEventFor(c, {
      workspaceId,
      type: 'member.removed',
      target: { type: 'user', id: target.userId, label: target.email },
      data: { role: target.role, revokedApiKeys: removed.revokedApiKeys.length, ...(type === 'team.member_left' ? { left: true } : {}) },
    })
    for (const key of removed.revokedApiKeys) {
      await recordOrgEventFor(c, {
        workspaceId,
        type: 'api_key.revoked',
        target: { type: 'api_key', id: key.id, label: key.name },
        data: { prefix: key.prefix, reason: type === 'team.member_left' ? 'member_left' : 'member_removed', ownerUserId: target.userId },
      })
    }
  }

  // ---- audit ----

  r.get('/:workspaceId/audit', async (c) => {
    const workspaceId = c.req.param('workspaceId')
    await requireWorkspaceRole(c, workspaceId, 'admin')
    const q = parseWith(auditQuerySchema, c.req.query())
    return c.json<TeamAuditLog>(await readTeamAudit(deps.db, workspaceId, q))
  })

  return r
}

/** /api/ee/invitations: the invitee's side. The token travels in the body, never in a logged path. */
export function invitationRoutes(deps: Deps) {
  const r = createRouter()
  const previewLimit = rateLimit({ name: 'team-invite-preview', limit: 30, windowMs: 60_000 })
  const acceptLimit = rateLimit({ name: 'team-invite-accept', limit: 20, windowMs: 60_000 })

  async function loadByToken(token: string) {
    const inv = await getInvitationByTokenHash(deps.db, sha256HexSync(token))
    if (!inv) throw new AppError('token_invalid', 'This invitation link is not valid. Ask a workspace admin to invite you again.')
    return inv
  }

  r.post('/preview', previewLimit, async (c) => {
    const { token } = await parseJson(c, tokenBodySchema)
    const inv = await loadByToken(token)
    const ws = await getWorkspace(deps.db, inv.workspaceId)
    if (!ws) throw new AppError('token_invalid', 'This invitation link is not valid.')
    const inviter = inv.invitedBy ? await getMember(deps.db, inv.workspaceId, inv.invitedBy) : null
    const body: InvitationPreview = {
      workspaceName: ws.name,
      invitedByName: inviter?.name ?? null,
      email: inv.email,
      role: inv.role,
      status: invitationStatus(inv, deps.clock()),
      expiresAt: inv.expiresAt.toISOString(),
      accountExists: (await findUserByEmail(deps.db, inv.email)) !== null,
    }
    return c.json(body)
  })

  r.post('/accept', acceptLimit, async (c) => {
    const auth = requireSessionAuth(c)
    const { token } = await parseJson(c, tokenBodySchema)
    const inv = await loadByToken(token)
    const now = deps.clock()
    const status = invitationStatus(inv, now)
    if (status === 'revoked') throw new AppError('token_invalid', 'This invitation was withdrawn. Ask a workspace admin to invite you again.')
    if (status === 'expired') throw new AppError('token_expired', 'This invitation has expired. Ask a workspace admin to send a new one.')
    if (status === 'accepted' && inv.acceptedBy !== auth.userId) {
      throw new AppError('token_invalid', 'This invitation was already used.')
    }
    if (normalizeEmail(auth.email) !== normalizeEmail(inv.email)) {
      throw new AppError('forbidden', `This invitation was sent to ${inv.email}. Sign in with that email address to accept it.`)
    }

    if (status === 'pending') {
      const ent = await entitlementsFor(deps, inv.workspaceId)
      assertFeature(ent, 'teams')
      const alreadyMember = (await getMember(deps.db, inv.workspaceId, auth.userId)) !== null
      await deps.db.transaction(async (tx) => {
        const claimed = await tx
          .update(teamInvitations)
          .set({ acceptedAt: now, acceptedBy: auth.userId })
          .where(and(eq(teamInvitations.id, inv.id), isNull(teamInvitations.acceptedAt), isNull(teamInvitations.revokedAt)))
          .returning({ id: teamInvitations.id })
        if (!claimed.length) throw new AppError('token_invalid', 'This invitation was already used or withdrawn.')
        if (!alreadyMember) {
          // The pending invitation held a seat; re-check in case the plan's seats were reduced since.
          const seats = await seatUsage(tx, ent, now)
          if (seats.limit !== null && seats.members + 1 > seats.limit) throw seatsExceeded(seats.limit, seats.used)
          await addMembership(tx, { workspaceId: inv.workspaceId, userId: auth.userId, role: inv.role, now })
        }
        // An accepted invitation is the authorized re-admission that lifts an explicit removal (#209).
        await tx
          .delete(teamMemberRemovals)
          .where(and(eq(teamMemberRemovals.workspaceId, inv.workspaceId), eq(teamMemberRemovals.userId, auth.userId)))
        await appendTeamEvent(tx, {
          workspaceId: inv.workspaceId,
          type: 'team.invitation_accepted',
          actor: actorOf(auth),
          target: { userId: auth.userId, email: inv.email },
          data: { invitationId: inv.id, role: inv.role, alreadyMember },
          ...requestMeta(c),
          at: now,
        })
      })
      await recordOrgEventFor(c, {
        workspaceId: inv.workspaceId,
        type: 'member.joined',
        actor: orgActorFor(auth),
        target: { type: 'user', id: auth.userId, label: inv.email },
        data: { role: inv.role, invitationId: inv.id },
      })
    }

    // The token was mailed to inv.email and the signed-in account has that address: that proves ownership.
    if (await markEmailVerifiedByProof(deps.db, { userId: auth.userId, provenEmail: inv.email, now })) {
      await recordOrgEventFor(c, {
        type: 'auth.email_verified',
        workspaceId: null,
        subjectUserId: auth.userId,
        actor: orgActorFor(auth),
        target: { type: 'user', id: auth.userId, label: inv.email },
        data: { method: 'team_invitation', invitationId: inv.id, workspaceId: inv.workspaceId },
      })
    }

    // Switch the session to the team so the web app lands in it.
    await activateWorkspace(deps, auth.sessionId!, auth.userId, inv.workspaceId)
    return c.json<AuthSession>(await authSessionFor(deps, auth.userId, inv.workspaceId, auth.csrfToken ?? ''))
  })

  return r
}

