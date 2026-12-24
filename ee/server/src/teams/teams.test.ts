import type { AuthSession, InvitationPreview, TeamAuditLog, TeamInvitation, TeamOverview, WorkspaceRole, WorkspaceSummary } from '@quillsign/core'
import { addMembership, setSubscription, users, type OrgEvent } from '@quillsign/server/plugin-api'
import { CookieJar, createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { orgAuditEvents } from '../org-audit/schema'
import { appendTeamEvent } from './audit'
import { backfillTeamMemberRemovals } from './backfill'
import { teamAuditEvents, teamMemberRemovals } from './schema'

const JSON_HEADERS = { 'content-type': 'application/json' }
let t: TestApp
afterEach(() => t?.close())

type Caller = { headers(extra?: Record<string, string>): Record<string, string> }

function call(u: Caller, method: string, path: string, body?: unknown) {
  return t.request(path, {
    method,
    headers: u.headers(body === undefined ? {} : JSON_HEADERS),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}
const code = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

interface Team {
  wsId: string
  owner: SeededUser
  admin: SeededUser
  member: SeededUser
  viewer: SeededUser
  stranger: SeededUser
}

/** Cloud instance; the owner creates a team workspace (any plan may), which gets its own Team plan. */
async function setupTeam(opts: { seats?: number; plan?: 'team' | 'free' | 'enterprise' } = {}): Promise<Team> {
  t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
  const owner = await seedUser(t.deps, { name: 'Olu Owner', email: 'olu@example.com' })
  await setSubscription(t.deps, owner.workspaceId, { plan: 'team', seats: 2, provider: 'manual' })
  const res = await call(owner, 'POST', '/api/workspaces', { name: 'Legal' })
  expect(res.status).toBe(201)
  const wsId = ((await res.json()) as WorkspaceSummary).id
  await setSubscription(t.deps, wsId, { plan: opts.plan ?? 'team', seats: opts.seats ?? 10, provider: 'manual' })
  // Members have a personal workspace like real accounts, and the team as their active workspace.
  const seed = async (role: WorkspaceRole, name: string) => {
    const u = await seedUser(t.deps, { name, email: `${name.toLowerCase()}@example.com` })
    await addMembership(t.deps.db, { workspaceId: wsId, userId: u.userId, role, now: t.clock() })
    expect((await call(u, 'POST', `/api/workspaces/${wsId}/activate`, {})).status).toBe(200)
    return u
  }
  const team = {
    wsId,
    owner,
    admin: await seed('admin', 'Ada'),
    member: await seed('member', 'Max'),
    viewer: await seed('viewer', 'Vic'),
    stranger: await seedUser(t.deps, { name: 'Sam Stranger', email: 'sam@example.com' }),
  }
  // Switch the owner's session to the team too.
  expect((await call(owner, 'POST', `/api/workspaces/${wsId}/activate`, {})).status).toBe(200)
  return team
}

const invite = (u: Caller, wsId: string, email: string, role: 'admin' | 'member' | 'viewer' = 'member') =>
  call(u, 'POST', `/api/ee/teams/${wsId}/invitations`, { email, role })

async function lastInviteToken(to: string): Promise<string> {
  const mails = await t.outbox({ kind: 'team_invitation', to })
  const url = mails.at(-1)?.meta.links.accept
  if (!url) throw new Error(`no invitation mail to ${to}`)
  return new URL(url).searchParams.get('token')!
}

/** Real signup over HTTP (the invitee has no account yet). */
async function signup(email: string, name = 'New Person'): Promise<Caller & { session: AuthSession }> {
  const jar = new CookieJar()
  const res = jar.store(
    await t.request('/api/auth/signup', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name, email, password: 'correct horse battery staple' }) }),
  )
  expect(res.status).toBe(201)
  const session = (await res.json()) as AuthSession
  return { session, headers: (extra = {}) => ({ cookie: jar.header(), 'x-csrf-token': session.csrfToken, ...extra }) }
}

describe('team overview + permissions matrix (HTTP)', () => {
  it('every member reads the overview; only owners/admins see invitations; non-members get 404', async () => {
    const tm = await setupTeam()
    expect((await invite(tm.owner, tm.wsId, 'new@example.com')).status).toBe(201)
    for (const [u, sees] of [[tm.owner, 1], [tm.admin, 1], [tm.member, 0], [tm.viewer, 0]] as const) {
      const res = await call(u, 'GET', `/api/ee/teams/${tm.wsId}`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as TeamOverview
      expect(body.members.map((m) => m.role).sort()).toEqual(['admin', 'member', 'owner', 'viewer'])
      expect(body.invitations).toHaveLength(sees)
      expect(body.seats).toEqual({ used: 5, members: 4, pendingInvitations: 1, limit: 10 })
      expect(body.entitled).toBe(true)
    }
    expect((await call(tm.stranger, 'GET', `/api/ee/teams/${tm.wsId}`)).status).toBe(404)
    expect((await t.request(`/api/ee/teams/${tm.wsId}`)).status).toBe(401)
    expect((await call(tm.member, 'GET', `/api/ee/teams/${tm.wsId}/invitations`)).status).toBe(403)
    expect((await call(tm.member, 'GET', `/api/ee/teams/${tm.wsId}/audit`)).status).toBe(403)
  })

  it('invite: owner and admin may, member/viewer 403, stranger 404; admins cannot be invited by members', async () => {
    const tm = await setupTeam()
    expect((await invite(tm.owner, tm.wsId, 'a1@example.com', 'admin')).status).toBe(201)
    expect((await invite(tm.admin, tm.wsId, 'a2@example.com', 'viewer')).status).toBe(201)
    const m = await invite(tm.member, tm.wsId, 'a3@example.com')
    expect(m.status).toBe(403)
    expect(await code(m)).toBe('forbidden')
    expect((await invite(tm.viewer, tm.wsId, 'a4@example.com')).status).toBe(403)
    expect((await invite(tm.stranger, tm.wsId, 'a5@example.com')).status).toBe(404)
    // owner role is never granted by invitation
    expect((await call(tm.owner, 'POST', `/api/ee/teams/${tm.wsId}/invitations`, { email: 'a6@example.com', role: 'owner' })).status).toBe(422)
  })

  it('change role follows the matrix and keeps an owner', async () => {
    const tm = await setupTeam()
    const patch = (u: Caller, target: SeededUser, role: WorkspaceRole) => call(u, 'PATCH', `/api/ee/teams/${tm.wsId}/members/${target.userId}`, { role })

    expect((await patch(tm.admin, tm.owner, 'member')).status).toBe(403) // admin cannot touch owners
    expect((await patch(tm.admin, tm.member, 'owner')).status).toBe(403) // nor grant owner
    expect((await patch(tm.member, tm.viewer, 'member')).status).toBe(403)
    expect((await patch(tm.member, tm.member, 'admin')).status).toBe(403) // no self-promotion
    expect((await patch(tm.stranger, tm.member, 'viewer')).status).toBe(404)

    const last = await patch(tm.owner, tm.owner, 'admin')
    expect(last.status).toBe(409)
    expect(await code(last)).toBe('invalid_state')

    const ok = await patch(tm.admin, tm.viewer, 'member')
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ userId: tm.viewer.userId, role: 'member' })
    expect((await patch(tm.owner, tm.admin, 'owner')).status).toBe(200)
    // Two owners now: the original may step down, and the new owner may demote the other.
    expect((await patch(tm.owner, tm.owner, 'admin')).status).toBe(200)
    expect((await patch(tm.admin, tm.owner, 'member')).status).toBe(200)
    // An unknown member is 404.
    expect((await patch(tm.admin, tm.stranger, 'viewer')).status).toBe(404)
    // The changed role is effective at once: the demoted former owner can no longer invite.
    expect((await invite(tm.owner, tm.wsId, 'later@example.com')).status).toBe(403)
  })

  it('remove: owner anyone, admin members/viewers only; nobody removes themselves', async () => {
    const tm = await setupTeam()
    const del = (u: Caller, target: SeededUser) => call(u, 'DELETE', `/api/ee/teams/${tm.wsId}/members/${target.userId}`)
    expect((await del(tm.admin, tm.owner)).status).toBe(403)
    expect((await del(tm.member, tm.viewer)).status).toBe(403)
    expect((await del(tm.owner, tm.owner)).status).toBe(403)
    expect((await del(tm.admin, tm.viewer)).status).toBe(204)
    expect((await del(tm.owner, tm.admin)).status).toBe(204)
    // Removed members lose access immediately (404, not 403).
    expect((await call(tm.admin, 'GET', `/api/ee/teams/${tm.wsId}`)).status).toBe(404)
    const members = ((await (await call(tm.owner, 'GET', `/api/ee/teams/${tm.wsId}`)).json()) as TeamOverview).members
    expect(members.map((m) => m.role).sort()).toEqual(['member', 'owner'])
  })

  it('leave: members leave and fall back to their personal workspace; the last owner cannot', async () => {
    const tm = await setupTeam()
    const pat = await seedUser(t.deps, { name: 'Pat', email: 'pat@example.com' })
    await addMembership(t.deps.db, { workspaceId: tm.wsId, userId: pat.userId, role: 'member', now: t.clock() })
    expect((await call(pat, 'POST', `/api/workspaces/${tm.wsId}/activate`, {})).status).toBe(200)

    expect((await call(pat, 'POST', `/api/ee/teams/${tm.wsId}/leave`, {})).status).toBe(204)
    const me = (await (await call(pat, 'GET', '/api/auth/me')).json()) as AuthSession
    expect(me.activeWorkspaceId).toBe(pat.workspaceId)
    expect(me.workspaces.map((w) => w.id)).toEqual([pat.workspaceId])

    const last = await call(tm.owner, 'POST', `/api/ee/teams/${tm.wsId}/leave`, {})
    expect(last.status).toBe(409)
    expect(await code(last)).toBe('invalid_state')
    expect((await call(tm.owner, 'POST', `/api/ee/teams/${tm.owner.workspaceId}/leave`, {})).status).toBe(409) // personal
    expect((await call(tm.stranger, 'POST', `/api/ee/teams/${tm.wsId}/leave`, {})).status).toBe(404)
  })

  it('mutations need CSRF', async () => {
    const tm = await setupTeam()
    const res = await t.request(`/api/ee/teams/${tm.wsId}/invitations`, {
      method: 'POST',
      headers: { cookie: `qs_session=${tm.owner.sessionToken}`, ...JSON_HEADERS },
      body: JSON.stringify({ email: 'x@example.com', role: 'member' }),
    })
    expect(res.status).toBe(403)
    expect(await code(res)).toBe('csrf_failed')
  })

  it('settings: owner/admin only; rename + member envelope access are audited', async () => {
    const tm = await setupTeam()
    expect((await call(tm.member, 'PATCH', `/api/ee/teams/${tm.wsId}`, { name: 'Nope' })).status).toBe(403)
    expect((await call(tm.admin, 'PATCH', `/api/ee/teams/${tm.wsId}`, {})).status).toBe(422)
    const res = await call(tm.admin, 'PATCH', `/api/ee/teams/${tm.wsId}`, { name: 'Legal & Compliance', memberEnvelopeAccess: 'own' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as TeamOverview
    expect(body.workspace.name).toBe('Legal & Compliance')
    expect(body.settings.memberEnvelopeAccess).toBe('own')
    // personal workspaces have no team settings
    expect((await call(tm.owner, 'PATCH', `/api/ee/teams/${tm.owner.workspaceId}`, { name: 'Mine' })).status).toBe(409)
  })
})

describe('invitations', () => {
  describe('accepting proves ownership of the invited address (task #192)', () => {
    /** Spy on org audit events (wrapping whatever the ee plugin installed). */
    function captureOrgEvents(): OrgEvent[] {
      const seen: OrgEvent[] = []
      const inner = t.deps.hooks.orgAudit
      t.deps.hooks.orgAudit = { record: async (e) => { seen.push(e); await inner.record(e) } }
      return seen
    }
    const verifiedAt = async (userId: string) =>
      (await t.deps.db.select({ at: users.emailVerifiedAt }).from(users).where(eq(users.id, userId)))[0]!.at

    it('marks an unverified account verified when its email matches the invite (case-insensitive), once', async () => {
      const tm = await setupTeam()
      const events = captureOrgEvents()
      expect((await invite(tm.owner, tm.wsId, 'Pat.Doe@Example.com')).status).toBe(201)
      const token = await lastInviteToken('pat.doe@example.com')
      const pat = await signup('  PAT.doe@EXAMPLE.com ', 'Pat Doe')
      expect(pat.session.user.emailVerified).toBe(false)

      const res = await call(pat, 'POST', '/api/ee/invitations/accept', { token })
      expect(res.status).toBe(200)
      expect(((await res.json()) as AuthSession).user.emailVerified).toBe(true)
      expect(await verifiedAt(pat.session.user.id)).toEqual(t.clock())
      const verified = events.filter((e) => e.type === 'auth.email_verified')
      expect(verified).toHaveLength(1)
      expect(verified[0]).toMatchObject({
        workspaceId: null,
        subjectUserId: pat.session.user.id,
        actor: { type: 'user', userId: pat.session.user.id },
        target: { type: 'user', id: pat.session.user.id, label: 'pat.doe@example.com' },
        data: { method: 'team_invitation', workspaceId: tm.wsId },
      })

      // Replaying the accept is idempotent and does not log a second verification.
      expect((await call(pat, 'POST', '/api/ee/invitations/accept', { token })).status).toBe(200)
      expect(events.filter((e) => e.type === 'auth.email_verified')).toHaveLength(1)
      const me = (await (await call(pat, 'GET', '/api/auth/me')).json()) as AuthSession
      expect(me.user.emailVerified).toBe(true)
    })

    it('never verifies a different address: another account is refused and stays unverified', async () => {
      const tm = await setupTeam()
      const events = captureOrgEvents()
      await invite(tm.owner, tm.wsId, 'invitee@example.com')
      const token = await lastInviteToken('invitee@example.com')
      const other = await signup('someone.else@example.com', 'Someone Else')

      const res = await call(other, 'POST', '/api/ee/invitations/accept', { token })
      expect(res.status).toBe(403)
      expect(await code(res)).toBe('forbidden')
      expect(await verifiedAt(other.session.user.id)).toBeNull()
      expect(events.filter((e) => e.type === 'auth.email_verified')).toEqual([])
    })

    it('an already verified account keeps its original verification time and logs nothing', async () => {
      const tm = await setupTeam()
      const events = captureOrgEvents()
      const earlier = new Date(t.clock().getTime() - 86_400_000)
      await t.deps.db.update(users).set({ emailVerifiedAt: earlier }).where(eq(users.id, tm.stranger.userId))
      await invite(tm.owner, tm.wsId, 'sam@example.com')
      expect((await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token: await lastInviteToken('sam@example.com') })).status).toBe(200)
      expect(await verifiedAt(tm.stranger.userId)).toEqual(earlier)
      expect(events.filter((e) => e.type === 'auth.email_verified')).toEqual([])
    })

    it('a withdrawn or expired invitation verifies nothing', async () => {
      const tm = await setupTeam()
      const res = await invite(tm.owner, tm.wsId, 'sam@example.com')
      const inv = (await res.json()) as TeamInvitation
      const token = await lastInviteToken('sam@example.com')
      expect((await call(tm.owner, 'DELETE', `/api/ee/teams/${tm.wsId}/invitations/${inv.id}`)).status).toBe(204)
      expect((await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token })).status).toBe(404)
      expect(await verifiedAt(tm.stranger.userId)).toBeNull()
    })
  })

  it('signup-then-accept: preview, create account, accept, land in the team', async () => {
    const tm = await setupTeam()
    const res = await invite(tm.admin, tm.wsId, 'New.Hire@Example.com', 'member')
    expect(res.status).toBe(201)
    const inv = (await res.json()) as TeamInvitation & { emailSent: boolean }
    expect(inv).toMatchObject({ email: 'new.hire@example.com', role: 'member', status: 'pending', emailSent: true, invitedBy: { userId: tm.admin.userId, name: 'Ada' } })

    const mail = (await t.outbox({ kind: 'team_invitation', to: 'new.hire@example.com' }))[0]!
    expect(mail.subject).toBe('Ada invited you to Legal on Quillsign')
    const token = await lastInviteToken('new.hire@example.com')
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(mail.meta.links.accept).toBe(`http://localhost:5173/invite?token=${token}`)

    const preview = await t.request('/api/ee/invitations/preview', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ token }) })
    expect(preview.status).toBe(200)
    expect(await preview.json()).toEqual<InvitationPreview>({
      workspaceName: 'Legal', invitedByName: 'Ada', email: 'new.hire@example.com', role: 'member', status: 'pending',
      expiresAt: inv.expiresAt, accountExists: false,
    })

    // Accepting needs a session.
    expect((await t.request('/api/ee/invitations/accept', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ token }) })).status).toBe(401)

    const newbie = await signup('new.hire@example.com', 'Nia Newhire')
    const accepted = await call(newbie, 'POST', '/api/ee/invitations/accept', { token })
    expect(accepted.status).toBe(200)
    const session = (await accepted.json()) as AuthSession
    expect(session.activeWorkspaceId).toBe(tm.wsId)
    expect(session.workspaces.find((w) => w.id === tm.wsId)).toMatchObject({ kind: 'team', role: 'member' })

    // Idempotent for the same user; useless for anyone else.
    expect((await call(newbie, 'POST', '/api/ee/invitations/accept', { token })).status).toBe(200)
    const other = await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token })
    expect(other.status).toBe(404)
    expect(await code(other)).toBe('token_invalid')

    const overview = (await (await call(tm.owner, 'GET', `/api/ee/teams/${tm.wsId}`)).json()) as TeamOverview
    expect(overview.invitations).toEqual([])
    expect(overview.seats).toMatchObject({ members: 5, pendingInvitations: 0 })
  })

  it('existing account: preview says so; another account cannot accept (403); wrong tokens are 404', async () => {
    const tm = await setupTeam()
    await invite(tm.owner, tm.wsId, 'sam@example.com', 'viewer')
    const token = await lastInviteToken('sam@example.com')
    const preview = (await (await t.request('/api/ee/invitations/preview', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ token }) })).json()) as InvitationPreview
    expect(preview.accountExists).toBe(true)

    const wrong = await call(tm.member, 'POST', '/api/ee/invitations/accept', { token })
    expect(wrong.status).toBe(403)
    expect(await code(wrong)).toBe('forbidden')
    const bogus = await t.request('/api/ee/invitations/preview', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ token: 'x'.repeat(43) }) })
    expect(bogus.status).toBe(404)
    expect(await code(bogus)).toBe('token_invalid')
    expect((await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token })).status).toBe(200)
  })

  it('duplicates, members and personal workspaces are refused', async () => {
    const tm = await setupTeam()
    expect((await invite(tm.owner, tm.wsId, 'dup@example.com')).status).toBe(201)
    const dup = await invite(tm.owner, tm.wsId, 'DUP@example.com')
    expect(dup.status).toBe(409)
    expect(await code(dup)).toBe('conflict')
    expect((await invite(tm.owner, tm.wsId, 'max@example.com')).status).toBe(409) // already a member
    const personal = await invite(tm.owner, tm.owner.workspaceId, 'p@example.com')
    expect(personal.status).toBe(409)
    expect(await code(personal)).toBe('invalid_state')
  })

  it('expiry, revoke and resend (token rotation)', async () => {
    const tm = await setupTeam()
    const inv = (await (await invite(tm.owner, tm.wsId, 'sam@example.com')).json()) as TeamInvitation
    const first = await lastInviteToken('sam@example.com')

    t.clock.advance(8 * 86_400_000)
    const expired = await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token: first })
    expect(expired.status).toBe(410)
    expect(await code(expired)).toBe('token_expired')

    const resent = await call(tm.admin, 'POST', `/api/ee/teams/${tm.wsId}/invitations/${inv.id}/resend`, {})
    expect(resent.status).toBe(200)
    expect(await resent.json()).toMatchObject({ status: 'pending', emailSent: true })
    const second = await lastInviteToken('sam@example.com')
    expect(second).not.toBe(first)
    expect(await code(await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token: first }))).toBe('token_invalid')

    expect((await call(tm.member, 'DELETE', `/api/ee/teams/${tm.wsId}/invitations/${inv.id}`)).status).toBe(403)
    expect((await call(tm.admin, 'DELETE', `/api/ee/teams/${tm.wsId}/invitations/${inv.id}`)).status).toBe(204)
    const revoked = await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token: second })
    expect(revoked.status).toBe(404)
    expect(await code(revoked)).toBe('token_invalid')
    expect((await call(tm.admin, 'POST', `/api/ee/teams/${tm.wsId}/invitations/${inv.id}/resend`, {})).status).toBe(409)
    // another workspace's invitation id is 404
    expect((await call(tm.owner, 'DELETE', `/api/ee/teams/${tm.owner.workspaceId}/invitations/${inv.id}`)).status).toBe(404)
  })
})

describe('seats and entitlement', () => {
  it('members + pending invitations count against Team seats', async () => {
    const tm = await setupTeam({ seats: 5 }) // 4 members already
    const ok = await invite(tm.owner, tm.wsId, 'fifth@example.com')
    expect(ok.status).toBe(201)
    const full = await invite(tm.owner, tm.wsId, 'sixth@example.com')
    expect(full.status).toBe(402)
    expect(await full.json()).toMatchObject({ error: { code: 'quota_exceeded', details: { key: 'seats', limit: 5, used: 5 } } })

    // Revoking frees the seat.
    const { id } = (await ok.json()) as TeamInvitation
    expect((await call(tm.owner, 'DELETE', `/api/ee/teams/${tm.wsId}/invitations/${id}`)).status).toBe(204)
    expect((await invite(tm.owner, tm.wsId, 'sixth@example.com')).status).toBe(201)

    // Seats reduced after inviting: accepting is refused while the team is full.
    await setSubscription(t.deps, tm.wsId, { plan: 'team', seats: 4, provider: 'manual' })
    const invitee = await signup('sixth@example.com')
    const res = await call(invitee, 'POST', '/api/ee/invitations/accept', { token: await lastInviteToken('sixth@example.com') })
    expect(res.status).toBe(402)
    expect(await code(res)).toBe('quota_exceeded')
  })

  it('without the teams feature: overview reads, granting access is 402, taking it away still works', async () => {
    const tm = await setupTeam({ plan: 'free' })
    const overview = (await (await call(tm.owner, 'GET', `/api/ee/teams/${tm.wsId}`)).json()) as TeamOverview
    expect(overview.entitled).toBe(false)
    const locked = await invite(tm.owner, tm.wsId, 'x@example.com')
    expect(locked.status).toBe(402)
    expect(await locked.json()).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'teams', requiredPlan: 'team' } } })
    expect((await call(tm.owner, 'PATCH', `/api/ee/teams/${tm.wsId}/members/${tm.member.userId}`, { role: 'admin' })).status).toBe(402)
    expect((await call(tm.owner, 'PATCH', `/api/ee/teams/${tm.wsId}/members/${tm.admin.userId}`, { role: 'viewer' })).status).toBe(200)
    expect((await call(tm.owner, 'DELETE', `/api/ee/teams/${tm.wsId}/members/${tm.member.userId}`)).status).toBe(204)
  })
})

describe('cloud: team workspace on its own plan (decision #196)', () => {
  it('a free user creates a team workspace; inviting is 402 until that workspace has Team', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
    const owner = await seedUser(t.deps, { name: 'Fay Free', email: 'fay@example.com' })
    const created = await call(owner, 'POST', '/api/workspaces', { name: 'Studio' })
    expect(created.status).toBe(201)
    const wsId = ((await created.json()) as WorkspaceSummary).id
    expect((await call(owner, 'POST', `/api/workspaces/${wsId}/activate`, {})).status).toBe(200)

    const overview = (await (await call(owner, 'GET', `/api/ee/teams/${wsId}`)).json()) as TeamOverview
    expect(overview).toMatchObject({ myRole: 'owner', entitled: false })
    const locked = await invite(owner, wsId, 'kai@example.com')
    expect(locked.status).toBe(402)
    expect(await locked.json()).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'teams', plan: 'free', requiredPlan: 'team' } } })
    expect(await t.outbox({ kind: 'team_invitation', to: 'kai@example.com' })).toHaveLength(0)

    // Team on the owner's personal workspace does not unlock the team workspace: its own plan decides.
    await setSubscription(t.deps, owner.workspaceId, { plan: 'team', seats: 2, provider: 'manual' })
    expect((await invite(owner, wsId, 'kai@example.com')).status).toBe(402)

    await setSubscription(t.deps, wsId, { plan: 'team', seats: 3, provider: 'manual' })
    expect((await invite(owner, wsId, 'kai@example.com')).status).toBe(201)
  })
})

describe('shared envelopes per role', () => {
  async function createEnvelope(u: Caller, title: string) {
    const res = await call(u, 'POST', '/api/envelopes', { title })
    expect(res.status).toBe(201)
    return ((await res.json()) as { id: string }).id
  }
  const titles = async (u: Caller) => ((await (await call(u, 'GET', '/api/envelopes')).json()) as { items: { title: string }[] }).items.map((e) => e.title).sort()

  it('view_all (default): members see all, change only their own; viewers read only; admins change all', async () => {
    const tm = await setupTeam()
    const ownerEnv = await createEnvelope(tm.owner, 'Owner NDA')
    const memberEnv = await createEnvelope(tm.member, 'Member NDA')
    expect((await call(tm.viewer, 'POST', '/api/envelopes', { title: 'Viewer' })).status).toBe(403)

    for (const u of [tm.owner, tm.admin, tm.member, tm.viewer]) expect(await titles(u)).toEqual(['Member NDA', 'Owner NDA'])
    expect((await call(tm.member, 'GET', `/api/envelopes/${ownerEnv}`)).status).toBe(200)
    const denied = await call(tm.member, 'PATCH', `/api/envelopes/${ownerEnv}`, { title: 'Hijack' })
    expect(denied.status).toBe(403)
    expect(await code(denied)).toBe('forbidden')
    expect((await call(tm.member, 'PATCH', `/api/envelopes/${memberEnv}`, { title: 'Member NDA v2' })).status).toBe(200)
    expect((await call(tm.admin, 'PATCH', `/api/envelopes/${memberEnv}`, { title: 'Member NDA' })).status).toBe(200)
    expect((await call(tm.viewer, 'PATCH', `/api/envelopes/${memberEnv}`, { title: 'x' })).status).toBe(403)
    expect((await call(tm.stranger, 'GET', `/api/envelopes/${memberEnv}`)).status).toBe(404)
  })

  it('own: members see only their own envelopes (others 404); edit_all: members change everything', async () => {
    const tm = await setupTeam()
    const ownerEnv = await createEnvelope(tm.owner, 'Owner NDA')
    await createEnvelope(tm.member, 'Member NDA')
    expect((await call(tm.owner, 'PATCH', `/api/ee/teams/${tm.wsId}`, { memberEnvelopeAccess: 'own' })).status).toBe(200)
    expect(await titles(tm.member)).toEqual(['Member NDA'])
    expect(await titles(tm.viewer)).toEqual(['Member NDA', 'Owner NDA'])
    expect((await call(tm.member, 'GET', `/api/envelopes/${ownerEnv}`)).status).toBe(404)
    expect((await call(tm.member, 'GET', `/api/envelopes/${ownerEnv}/audit`)).status).toBe(404)

    expect((await call(tm.owner, 'PATCH', `/api/ee/teams/${tm.wsId}`, { memberEnvelopeAccess: 'edit_all' })).status).toBe(200)
    expect(await titles(tm.member)).toEqual(['Member NDA', 'Owner NDA'])
    expect((await call(tm.member, 'PATCH', `/api/envelopes/${ownerEnv}`, { title: 'Owner NDA v2' })).status).toBe(200)
    expect((await call(tm.viewer, 'PATCH', `/api/envelopes/${ownerEnv}`, { title: 'x' })).status).toBe(403)
  })
})

describe('membership audit trail', () => {
  it('records every change, hash-chained; tampering is detected', async () => {
    const tm = await setupTeam()
    const inv = (await (await invite(tm.owner, tm.wsId, 'sam@example.com', 'viewer')).json()) as TeamInvitation
    await call(tm.stranger, 'POST', '/api/ee/invitations/accept', { token: await lastInviteToken('sam@example.com') })
    await call(tm.owner, 'PATCH', `/api/ee/teams/${tm.wsId}/members/${tm.stranger.userId}`, { role: 'member' })
    await call(tm.admin, 'DELETE', `/api/ee/teams/${tm.wsId}/members/${tm.stranger.userId}`)
    await call(tm.viewer, 'POST', `/api/ee/teams/${tm.wsId}/leave`, {})

    const res = await call(tm.admin, 'GET', `/api/ee/teams/${tm.wsId}/audit`)
    expect(res.status).toBe(200)
    const log = (await res.json()) as TeamAuditLog
    expect(log.chainValid).toBe(true)
    expect(log.items.map((e) => [e.seq, e.type])).toEqual([
      [1, 'team.member_invited'],
      [2, 'team.invitation_accepted'],
      [3, 'team.member_role_changed'],
      [4, 'team.member_removed'],
      [5, 'team.member_left'],
    ])
    expect(log.items[0]).toMatchObject({ actor: { userId: tm.owner.userId, label: 'Olu Owner <olu@example.com>' }, target: { email: 'sam@example.com' }, data: { invitationId: inv.id, role: 'viewer' } })
    expect(log.items[2]!.data).toEqual({ from: 'viewer', to: 'member' })
    expect(log.headHash).toBe(log.items[4]!.hash)
    // Tokens never land in the audit trail.
    expect(JSON.stringify(log)).not.toContain(await lastInviteToken('sam@example.com'))

    const page = (await (await call(tm.admin, 'GET', `/api/ee/teams/${tm.wsId}/audit?afterSeq=3&limit=1`)).json()) as TeamAuditLog
    expect(page.items.map((e) => e.seq)).toEqual([4])

    await t.deps.db.update(teamAuditEvents).set({ data: { from: 'viewer', to: 'owner' } }).where(eq(teamAuditEvents.seq, 3))
    expect(((await (await call(tm.admin, 'GET', `/api/ee/teams/${tm.wsId}/audit`)).json()) as TeamAuditLog).chainValid).toBe(false)
  })
})

describe('removed members lose their API keys and workspace sessions (task #191)', () => {
  const bearer = (secret: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${secret}`, ...extra })
  async function createKey(u: Caller, name: string) {
    const res = await call(u, 'POST', '/api/api-keys', { name })
    expect(res.status).toBe(201)
    return (await res.json()) as { apiKey: { id: string; prefix: string }; secret: string }
  }
  const activeWorkspace = async (u: Caller) => ((await (await call(u, 'GET', '/api/auth/me')).json()) as AuthSession).activeWorkspaceId
  const personalWorkspace = async (u: Caller) =>
    ((await (await call(u, 'GET', '/api/auth/me')).json()) as AuthSession).workspaces.find((w) => w.kind === 'personal')!.id

  it('remove: the member’s team keys are revoked (401), others keep working; team + org audit record it', async () => {
    const tm = await setupTeam({ plan: 'enterprise' })
    const memberKey = await createKey(tm.member, 'Max CI')
    const ownerKey = await createKey(tm.owner, 'Owner CI')
    expect((await t.request('/api/envelopes', { headers: bearer(memberKey.secret) })).status).toBe(200)

    expect((await call(tm.owner, 'DELETE', `/api/ee/teams/${tm.wsId}/members/${tm.member.userId}`)).status).toBe(204)
    expect((await t.request('/api/envelopes', { headers: bearer(memberKey.secret) })).status).toBe(401)
    expect((await t.request('/api/envelopes', { headers: bearer(ownerKey.secret) })).status).toBe(200)
    // The member's session lands in their personal workspace.
    expect(await activeWorkspace(tm.member)).toBe(await personalWorkspace(tm.member))

    // Re-inviting them does not bring the old key back.
    await addMembership(t.deps.db, { workspaceId: tm.wsId, userId: tm.member.userId, role: 'member', now: t.clock() })
    expect((await t.request('/api/envelopes', { headers: bearer(memberKey.secret) })).status).toBe(401)

    const log = (await (await call(tm.owner, 'GET', `/api/ee/teams/${tm.wsId}/audit`)).json()) as TeamAuditLog
    expect(log.items.at(-1)).toMatchObject({
      type: 'team.member_removed',
      target: { userId: tm.member.userId },
      data: { role: 'member', revokedApiKeys: [{ id: memberKey.apiKey.id, prefix: memberKey.apiKey.prefix }] },
    })
    const org = await t.deps.db.select().from(orgAuditEvents).where(eq(orgAuditEvents.workspaceId, tm.wsId))
    const removed = org.find((e) => e.type === 'member.removed')!
    expect(removed).toMatchObject({ actorUserId: tm.owner.userId, targetId: tm.member.userId, data: { role: 'member', revokedApiKeys: 1 } })
    const revoked = org.filter((e) => e.type === 'api_key.revoked')
    expect(revoked).toHaveLength(1)
    expect(revoked[0]).toMatchObject({
      actorUserId: tm.owner.userId,
      targetType: 'api_key',
      targetId: memberKey.apiKey.id,
      targetLabel: 'Max CI',
      data: { prefix: memberKey.apiKey.prefix, reason: 'member_removed', ownerUserId: tm.member.userId },
    })
    expect(revoked[0]!.seq).toBeGreaterThan(removed.seq)
  })

  it('leave: the leaver’s team keys are revoked and their session falls back to the personal workspace', async () => {
    const tm = await setupTeam({ plan: 'enterprise' })
    const key = await createKey(tm.admin, 'Ada CI')
    expect((await call(tm.admin, 'POST', `/api/ee/teams/${tm.wsId}/leave`, {})).status).toBe(204)
    expect((await t.request('/api/envelopes', { headers: bearer(key.secret) })).status).toBe(401)
    expect(await activeWorkspace(tm.admin)).toBe(await personalWorkspace(tm.admin))
    const org = await t.deps.db.select().from(orgAuditEvents).where(eq(orgAuditEvents.workspaceId, tm.wsId))
    expect(org.find((e) => e.type === 'api_key.revoked')).toMatchObject({ actorUserId: tm.admin.userId, targetId: key.apiKey.id, data: { reason: 'member_left' } })
  })

  it('a removal that would leave no owner revokes nothing', async () => {
    const tm = await setupTeam()
    const key = await createKey(tm.owner, 'Owner CI')
    expect((await call(tm.owner, 'POST', `/api/ee/teams/${tm.wsId}/leave`, {})).status).toBe(409)
    expect((await t.request('/api/envelopes', { headers: bearer(key.secret) })).status).toBe(200)
  })

  it('downgraded to viewer: the key keeps reading but can no longer create, change or send envelopes', async () => {
    const tm = await setupTeam()
    const key = await createKey(tm.member, 'Max CI')
    const created = await t.request('/api/envelopes', { method: 'POST', headers: bearer(key.secret, JSON_HEADERS), body: JSON.stringify({ title: 'Draft NDA' }) })
    expect(created.status).toBe(201)
    const envId = ((await created.json()) as { id: string }).id

    expect((await call(tm.owner, 'PATCH', `/api/ee/teams/${tm.wsId}/members/${tm.member.userId}`, { role: 'viewer' })).status).toBe(200)

    const asKey = (method: string, path: string, body?: unknown) =>
      t.request(path, { method, headers: bearer(key.secret, JSON_HEADERS), ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    expect((await asKey('GET', `/api/envelopes/${envId}`)).status).toBe(200)
    expect((await asKey('POST', `/api/envelopes/${envId}/send`, {})).status).toBe(403)
    expect((await asKey('PATCH', `/api/envelopes/${envId}`, { title: 'x' })).status).toBe(403)
    expect((await asKey('POST', '/api/envelopes', { title: 'Another' })).status).toBe(403)
  })
})

describe('removals made before #209 are backfilled from the team audit log (#226)', () => {
  it('records outstanding removals only, respecting re-admission and current membership; idempotent', async () => {
    const tm = await setupTeam()
    const pat = await seedUser(t.deps, { name: 'Pat', email: 'pat@example.com' })
    await addMembership(t.deps.db, { workspaceId: tm.wsId, userId: pat.userId, role: 'member', now: t.clock() })
    const del = (target: SeededUser) => call(tm.owner, 'DELETE', `/api/ee/teams/${tm.wsId}/members/${target.userId}`)
    // member: removed, still out. viewer: removed, then re-added directly. admin: removed, then accepted an
    // invitation (event) and left again. pat: left on their own (never a removal).
    for (const u of [tm.member, tm.viewer, tm.admin]) expect((await del(u)).status).toBe(204)
    expect((await call(pat, 'POST', `/api/ee/teams/${tm.wsId}/leave`, {})).status).toBe(204)
    await addMembership(t.deps.db, { workspaceId: tm.wsId, userId: tm.viewer.userId, role: 'viewer', now: t.clock() })
    const actor = { userId: tm.admin.userId, label: 'Ada' }
    const target = { userId: tm.admin.userId, email: 'ada@example.com' }
    await appendTeamEvent(t.deps.db, { workspaceId: tm.wsId, type: 'team.invitation_accepted', actor, target, data: {}, at: t.clock() })
    await appendTeamEvent(t.deps.db, { workspaceId: tm.wsId, type: 'team.member_left', actor, target, data: {}, at: t.clock() })
    // Pre-upgrade database: the removals table is empty.
    await t.deps.db.delete(teamMemberRemovals)

    expect(await backfillTeamMemberRemovals(t.deps)).toEqual({ inserted: 1 })
    const rows = await t.deps.db.select().from(teamMemberRemovals)
    expect(rows).toEqual([expect.objectContaining({ workspaceId: tm.wsId, userId: tm.member.userId, removedBy: tm.owner.userId })])
    expect(await backfillTeamMemberRemovals(t.deps)).toEqual({ inserted: 0 })
    expect(await t.deps.db.select().from(teamMemberRemovals)).toEqual(rows)
  })
})
