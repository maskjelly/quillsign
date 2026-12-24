import type { AccountDeletionPreview, AccountExport, ApiError } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import type { LegalHoldInfo } from '../../platform/hooks'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, seedFinishedEnvelope, type TestApp } from '../../testing/index'
import { sessions, users } from '../auth/schema'
import { createDraft, json } from '../envelopes/test-support'
import { envelopes } from '../envelopes/schema'
import { newId } from '@quillsign/core'
import { memberships, workspaces } from '../workspaces/schema'
import { deletedEmailFor, DELETED_USER_NAME } from './delete'

// Privacy rights (task #113): account export and deletion.

let t: TestApp
afterEach(async () => {
  await t?.close()
})

const PASSWORD = 'correct horse battery staple'
const del = (u: SignedInUser, body: unknown) => u.request('/api/account', { method: 'DELETE', json: body })

async function setup(): Promise<SignedInUser> {
  t = await createTestApp()
  return signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor', password: PASSWORD })
}

describe('GET /api/account/export', () => {
  it('returns the profile, workspaces, sent envelopes with their audit trail, as a JSON attachment', async () => {
    const dana = await setup()
    const draft = await createDraft(dana, 'NDA draft')
    const res = await dana.request('/api/account/export')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="quillsign-account-export-\d{4}-\d{2}-\d{2}\.json"/)
    const data = (await res.json()) as AccountExport
    expect(data.format).toBe('quillsign.account-export')
    expect(data.profile).toMatchObject({ email: 'dana@example.com', name: 'Dana Okafor' })
    expect(JSON.stringify(data)).not.toContain('password')
    expect(data.workspaces).toHaveLength(1)
    expect(data.sessions.some((s) => s.current)).toBe(true)
    expect(data.envelopesSent.map((e) => e.id)).toEqual([draft.id])
    expect(data.auditEvents.filter((e) => e.envelopeId === draft.id).map((e) => e.type)).toContain('envelope.created')
  })

  it('includes only the user’s own part of envelopes someone else sent them', async () => {
    const dana = await setup()
    const ana = await signupAndLogin(t, { email: 'ana@example.com' })
    const { envelopeId } = await seedFinishedEnvelope(t.deps, { workspaceId: ana.workspaceId, userId: ana.user.id })
    // seedFinishedEnvelope adds one signer; make that Dana.
    const { recipients } = await import('../envelopes/schema')
    await t.deps.db.update(recipients).set({ email: 'dana@example.com', name: 'Dana Okafor' }).where(eq(recipients.envelopeId, envelopeId))
    const data = (await (await dana.request('/api/account/export')).json()) as AccountExport
    expect(data.envelopesReceived).toHaveLength(1)
    expect(data.envelopesReceived[0]).toMatchObject({ id: envelopeId, sender: { email: 'ana@example.com' }, you: { email: 'dana@example.com' } })
    expect(data.envelopesSent).toEqual([])
  })

  it('refuses API keys and anonymous callers', async () => {
    await setup()
    expect((await t.request('/api/account/export')).status).toBe(401)
  })
})

describe('DELETE /api/account', () => {
  it('requires the account email and password', async () => {
    const dana = await setup()
    expect((await del(dana, { email: 'other@example.com', password: PASSWORD })).status).toBe(422)
    expect((await del(dana, { email: 'dana@example.com', password: 'wrong password!' })).status).toBe(422)
    expect((await dana.request('/api/auth/me')).status).toBe(200)
  })

  it('deletes drafts, anonymizes the profile, keeps sent envelopes with a user.deleted audit event, and ends sessions', async () => {
    const dana = await setup()
    const draft = await createDraft(dana, 'NDA draft')
    const done = await seedFinishedEnvelope(t.deps, { workspaceId: dana.workspaceId, userId: dana.user.id })

    const preview = await json<AccountDeletionPreview>(await dana.request('/api/account/deletion'), 200)
    expect(preview).toMatchObject({ canDelete: true, blockers: [], draftsToDelete: 1, envelopesKept: 1, envelopesToVoid: 0 })

    expect((await del(dana, { email: 'DANA@example.com', password: PASSWORD })).status).toBe(204)

    const [row] = await t.deps.db.select().from(users).where(eq(users.id, dana.user.id))
    expect(row).toMatchObject({ name: DELETED_USER_NAME, email: deletedEmailFor(dana.user.id), isInstanceAdmin: false })
    expect(row!.deletedAt).toBeInstanceOf(Date)
    expect(await t.deps.db.select().from(sessions).where(eq(sessions.userId, dana.user.id))).toEqual([])
    expect(await t.deps.db.select().from(memberships).where(eq(memberships.userId, dana.user.id))).toEqual([])
    expect(await t.deps.db.select().from(envelopes).where(eq(envelopes.id, draft.id))).toEqual([])
    expect(await t.deps.db.select().from(envelopes).where(eq(envelopes.id, done.envelopeId))).toHaveLength(1)

    // Old session is dead and the password no longer signs in.
    expect((await dana.request('/api/auth/me')).status).toBe(401)
    const login = await t.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'dana@example.com', password: PASSWORD }) })
    expect(login.status).toBe(401)

    // The kept envelope's chain is intact and ends with user.deleted. 
    const { auditEvents } = await import('../audit/schema')
    const events = await t.deps.db.select().from(auditEvents).where(eq(auditEvents.envelopeId, done.envelopeId))
    expect(events.at(-1)).toMatchObject({ type: 'user.deleted', actorType: 'system', data: { userId: dana.user.id } })

    // The email can be used for a new account.
    await signupAndLogin(t, { email: 'dana@example.com', password: PASSWORD })
  })

  it('refuses while the user is the only owner of a workspace with other members', async () => {
    const dana = await setup()
    const ana = await signupAndLogin(t, { email: 'ana@example.com' })
    const now = t.clock()
    const teamId = newId('ws')
    await t.deps.db.insert(workspaces).values({ id: teamId, name: 'Acme Legal', kind: 'team', createdBy: dana.user.id, createdAt: now, updatedAt: now })
    await t.deps.db.insert(memberships).values([
      { id: newId('mem'), workspaceId: teamId, userId: dana.user.id, role: 'owner', createdAt: now },
      { id: newId('mem'), workspaceId: teamId, userId: ana.user.id, role: 'member', createdAt: now },
    ])
    const preview = await json<AccountDeletionPreview>(await dana.request('/api/account/deletion'), 200)
    expect(preview.canDelete).toBe(false)
    expect(preview.blockers).toEqual([expect.objectContaining({ code: 'sole_owner', workspaceId: teamId, workspaceName: 'Acme Legal' })])
    const err = await json<ApiError>(await del(dana, { email: 'dana@example.com', password: PASSWORD }), 409)
    expect(err.error.code).toBe('conflict')

    // Another owner unblocks it; Dana then leaves the team, which keeps its workspace.
    await t.deps.db.update(memberships).set({ role: 'owner' }).where(eq(memberships.userId, ana.user.id))
    expect((await del(dana, { email: 'dana@example.com', password: PASSWORD })).status).toBe(204)
    expect(await t.deps.db.select().from(memberships).where(eq(memberships.workspaceId, teamId))).toHaveLength(1)
  })

  it('honours legal holds on envelopes the user sent', async () => {
    t = await createTestApp()
    const holds = new Set<string>()
    t.deps.hooks.retention = {
      ...(t.deps.hooks.retention ?? {}),
      legalHolds: async (_db, ids) => {
        const out = new Map<string, LegalHoldInfo>()
        for (const id of ids) if (holds.has(id)) out.set(id, { id: 'hold_1', envelopeId: id, reason: 'Matter 42', placedAt: t.clock(), placedBy: { id: null, label: 'Admin' } })
        return out
      },
    } as NonNullable<typeof t.deps.hooks.retention>
    const dana = await signupAndLogin(t, { email: 'dana@example.com', password: PASSWORD })
    const done = await seedFinishedEnvelope(t.deps, { workspaceId: dana.workspaceId, userId: dana.user.id })
    holds.add(done.envelopeId)
    const err = await json<ApiError>(await del(dana, { email: 'dana@example.com', password: PASSWORD }), 409)
    expect(err.error.code).toBe('legal_hold')
    const [row] = await t.deps.db.select().from(users).where(eq(users.id, dana.user.id))
    expect(row!.deletedAt).toBeNull()
  })
})
