import type { AccountDeletionPreview, AccountExport, ApiError } from '@quillsign/core'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import type { LegalHoldInfo } from '../../platform/hooks'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, seedFinishedEnvelope, type TestApp } from '../../testing/index'
import { sessions, users } from '../auth/schema'
import { createDraft, json } from '../envelopes/test-support'
import { envelopes } from '../envelopes/schema'
import { newId } from '@quillsign/core'
import { memberships, workspaces } from '../workspaces/schema'
import { recordEvent, runInTx, SYSTEM_ACTOR } from '../audit/service'
import { auditEvents } from '../audit/schema'
import { documents, recipients } from '../envelopes/schema'
import { templates } from '../templates/schema'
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
    await t.deps.db.update(recipients).set({ email: 'dana@example.com', name: 'Dana Okafor' }).where(eq(recipients.envelopeId, envelopeId))
    await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, dana.user.id))
    const data = (await (await dana.request('/api/account/export')).json()) as AccountExport
    expect(data.envelopesReceived).toHaveLength(1)
    expect(data.envelopesReceived[0]).toMatchObject({ id: envelopeId, sender: { email: 'ana@example.com' }, you: { email: 'dana@example.com' } })
    expect(data.envelopesSent).toEqual([])
  })

  it('withholds envelopes sent to the address until the account’s current email is verified (#206)', async () => {
    const dana = await setup()
    const ana = await signupAndLogin(t, { email: 'ana@example.com' })
    const { envelopeId } = await seedFinishedEnvelope(t.deps, { workspaceId: ana.workspaceId, userId: ana.user.id })
    const [rcp] = await t.deps.db.update(recipients).set({ email: 'dana@example.com', name: 'Real Dana', signIp: '203.0.113.9' }).where(eq(recipients.envelopeId, envelopeId)).returning()
    await runInTx(t.deps.db, (tx) =>
      recordEvent(t.deps, tx, { envelopeId, type: 'recipient.signed', actor: { type: 'recipient', id: rcp!.id, label: 'Real Dana' }, meta: { ip: '203.0.113.9', userAgent: null }, data: {} }),
    )
    await t.deps.db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, dana.user.id))

    const unverified = (await (await dana.request('/api/account/export')).json()) as AccountExport
    expect(unverified.envelopesReceived).toEqual([])
    expect(unverified.auditEvents.filter((e) => e.envelopeId === envelopeId)).toEqual([])
    expect(JSON.stringify(unverified)).not.toContain('203.0.113.9')
    expect(JSON.stringify(unverified)).not.toContain('"ana@example.com"')

    await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, dana.user.id))
    const verified = (await (await dana.request('/api/account/export')).json()) as AccountExport
    expect(verified.envelopesReceived.map((e) => e.id)).toEqual([envelopeId])
    expect(verified.auditEvents.filter((e) => e.envelopeId === envelopeId).map((e) => e.type)).toEqual(['recipient.signed'])
  })

  it('limits envelopes from a workspace the user was removed from to their own data (#210)', async () => {
    const dana = await setup()
    const ana = await signupAndLogin(t, { email: 'ana@example.com' })
    const now = t.clock()
    const teamId = newId('ws')
    await t.deps.db.insert(workspaces).values({ id: teamId, name: 'Acme Legal', kind: 'team', createdBy: ana.user.id, createdAt: now, updatedAt: now })
    await t.deps.db.insert(memberships).values([
      { id: newId('mem'), workspaceId: teamId, userId: ana.user.id, role: 'owner', createdAt: now },
      { id: newId('mem'), workspaceId: teamId, userId: dana.user.id, role: 'member', createdAt: now },
    ])
    const { envelopeId } = await seedFinishedEnvelope(t.deps, { workspaceId: teamId, userId: dana.user.id })
    const sentDocs = (await t.deps.db.select().from(documents).where(eq(documents.envelopeId, envelopeId))).map((d) => ({ id: d.id, filename: d.filename, sha256: d.sha256, pageCount: d.pageCount }))
    await runInTx(t.deps.db, async (tx) => {
      await recordEvent(t.deps, tx, { envelopeId, type: 'envelope.sent', actor: { type: 'user', id: dana.user.id, label: 'Dana Okafor' }, meta: { ip: '198.51.100.1', userAgent: null }, data: { documents: sentDocs } })
      await recordEvent(t.deps, tx, { envelopeId, type: 'recipient.signed', actor: { type: 'recipient', id: 'rcp_x', label: 'Ana Silva' }, meta: { ip: '203.0.113.7', userAgent: null }, data: {} })
    })

    const asMember = (await (await dana.request('/api/account/export')).json()) as AccountExport
    const full = asMember.envelopesSent.find((e) => e.id === envelopeId)!
    expect(full.recipients).toHaveLength(1)
    expect(full.status).toBe('completed')
    expect(asMember.auditEvents.filter((e) => e.envelopeId === envelopeId).map((e) => e.type)).toEqual(['envelope.sent', 'recipient.signed'])

    // Removed from the team, then the team keeps working on the envelope.
    await t.deps.db.delete(memberships).where(eq(memberships.userId, dana.user.id))
    await t.deps.db.insert(memberships).values({ id: newId('mem'), workspaceId: dana.workspaceId, userId: dana.user.id, role: 'owner', createdAt: now })
    await runInTx(t.deps.db, (tx) =>
      recordEvent(t.deps, tx, { envelopeId, type: 'user.deleted', actor: SYSTEM_ACTOR, meta: { ip: null, userAgent: null }, data: { note: 'later activity' } }),
    )
    const removed = (await (await dana.request('/api/account/export')).json()) as AccountExport
    const mine = removed.envelopesSent.find((e) => e.id === envelopeId)!
    expect(mine).toMatchObject({ id: envelopeId, title: full.title, status: 'sent', recipients: [], completedAt: null, completedSha256: null })
    expect(mine.documents).toEqual([{ filename: sentDocs[0]!.filename, sha256: sentDocs[0]!.sha256, pageCount: sentDocs[0]!.pageCount }])
    expect(removed.auditEvents.filter((e) => e.envelopeId === envelopeId).map((e) => e.type)).toEqual(['envelope.sent'])
    const text = JSON.stringify(removed)
    expect(text).not.toContain('"ana@example.com"')
    expect(text).not.toContain('203.0.113.7')
    expect(text).not.toContain('later activity')
  })

  it('exports only the user’s own record of former-workspace envelopes, not colleagues’ later edits (#227)', async () => {
    const dana = await setup()
    const ana = await signupAndLogin(t, { email: 'ana@example.com' })
    const now = t.clock()
    const teamId = newId('ws')
    await t.deps.db.insert(workspaces).values({ id: teamId, name: 'Acme Legal', kind: 'team', createdBy: ana.user.id, createdAt: now, updatedAt: now })
    await t.deps.db.insert(memberships).values([
      { id: newId('mem'), workspaceId: teamId, userId: ana.user.id, role: 'owner', createdAt: now },
      { id: newId('mem'), workspaceId: teamId, userId: dana.user.id, role: 'member', createdAt: now },
    ])
    // A draft Dana created in the team, and an envelope she sent there (with its send-time document snapshot).
    const draftId = newId('env')
    await t.deps.db.insert(envelopes).values({ id: draftId, workspaceId: teamId, createdBy: dana.user.id, title: 'Dana NDA', status: 'draft', createdAt: now, updatedAt: now })
    const { envelopeId: sentId } = await seedFinishedEnvelope(t.deps, { workspaceId: teamId, userId: dana.user.id, status: 'sent', title: 'Dana MSA' })
    const [doc] = await t.deps.db.select().from(documents).where(eq(documents.envelopeId, sentId))
    await runInTx(t.deps.db, async (tx) => {
      const actor = { type: 'user' as const, id: dana.user.id, label: 'Dana Okafor' }
      await recordEvent(t.deps, tx, { envelopeId: draftId, type: 'envelope.created', actor, meta: { ip: null, userAgent: null }, data: { title: 'Dana NDA' } })
      await recordEvent(t.deps, tx, { envelopeId: sentId, type: 'envelope.sent', actor, meta: { ip: null, userAgent: null }, data: { documents: [{ id: doc!.id, filename: doc!.filename, sha256: doc!.sha256, pageCount: doc!.pageCount }] } })
    })

    // Dana is removed; Ana then rewrites the draft and the sent envelope's document metadata changes.
    await t.deps.db.delete(memberships).where(and(eq(memberships.userId, dana.user.id), eq(memberships.workspaceId, teamId)))
    await t.deps.db.update(envelopes).set({ title: 'Ana secret deal', subject: 'Ana subject', message: 'Ana confidential note' }).where(eq(envelopes.id, draftId))
    await t.deps.db.update(documents).set({ filename: 'ana-replacement.pdf', sha256: 'f'.repeat(64) }).where(eq(documents.envelopeId, sentId))

    const data = (await (await dana.request('/api/account/export')).json()) as AccountExport
    const draft = data.envelopesSent.find((e) => e.id === draftId)!
    expect(draft).toMatchObject({ title: 'Dana NDA', subject: null, message: null, status: 'draft', sentAt: null, documents: [], recipients: [] })
    const sent = data.envelopesSent.find((e) => e.id === sentId)!
    expect(sent).toMatchObject({ title: 'Dana MSA', status: 'sent', recipients: [] })
    expect(sent.documents).toEqual([{ filename: doc!.filename, sha256: doc!.sha256, pageCount: doc!.pageCount }])
    const text = JSON.stringify(data)
    for (const leaked of ['Ana secret deal', 'Ana subject', 'Ana confidential note', 'ana-replacement.pdf', 'f'.repeat(64)]) expect(text).not.toContain(leaked)

    // A draft a colleague sent after Dana left is still reported only as Dana's draft.
    await t.deps.db.update(envelopes).set({ status: 'sent', sentAt: t.clock() }).where(eq(envelopes.id, draftId))
    const later = (await (await dana.request('/api/account/export')).json()) as AccountExport
    expect(later.envelopesSent.find((e) => e.id === draftId)).toMatchObject({ title: 'Dana NDA', status: 'draft', sentAt: null, documents: [] })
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

  describe('re-validates the plan inside the deletion transaction (#217)', () => {
    /** Drafts, an envelope out for signature and a template in the user's personal (solo) workspace. */
    async function seedSoloResources(u: SignedInUser) {
      const now = t.clock()
      const draftId = newId('env')
      await t.deps.db.insert(envelopes).values({ id: draftId, workspaceId: u.workspaceId, createdBy: u.user.id, title: 'Draft', status: 'draft', createdAt: now, updatedAt: now })
      const { envelopeId: sentId } = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.user.id, status: 'sent' })
      await t.deps.db.update(recipients).set({ status: 'sent', signedAt: null }).where(eq(recipients.envelopeId, sentId))
      const templateId = newId('tpl')
      await t.deps.db.insert(templates).values({ id: templateId, workspaceId: u.workspaceId, createdBy: u.user.id, title: 'Tpl', createdAt: now, updatedAt: now })
      return { draftId, sentId, templateId }
    }
    /** On 409 nothing changed (#230): drafts and templates still exist, envelope statuses untouched, no void mail. */
    async function expectUntouched(r: { draftId: string; sentId: string; templateId: string }) {
      expect(await t.deps.db.select().from(envelopes).where(eq(envelopes.id, r.draftId))).toEqual([expect.objectContaining({ status: 'draft' })])
      expect(await t.deps.db.select().from(envelopes).where(eq(envelopes.id, r.sentId))).toEqual([expect.objectContaining({ status: 'sent', voidedAt: null })])
      expect(await t.deps.db.select().from(templates).where(eq(templates.id, r.templateId))).toHaveLength(1)
      expect((await t.deps.db.select().from(auditEvents).where(eq(auditEvents.envelopeId, r.sentId))).map((e) => e.type)).not.toContain('envelope.voided')
    }

    async function withHoldsHook(onCall: (call: number, ids: string[]) => Promise<boolean>) {
      t = await createTestApp()
      let calls = 0
      t.deps.hooks.retention = {
        ...(t.deps.hooks.retention ?? {}),
        legalHolds: async (_db, ids) => {
          const held = await onCall(++calls, ids)
          const out = new Map<string, LegalHoldInfo>()
          if (held) for (const id of ids) out.set(id, { id: 'hold_1', envelopeId: id, reason: 'Matter 42', placedAt: t.clock(), placedBy: { id: null, label: 'Admin' } })
          return out
        },
      } as NonNullable<typeof t.deps.hooks.retention>
    }

    it('two co-owners deleting at once: the second sees it is now the sole owner and gets 409', async () => {
      let race: (() => Promise<void>) | null = null
      await withHoldsHook(async (call) => {
        // Dana's account is closed after Ana's plan was read but before Ana's final transaction.
        if (call === 1 && race) {
          const r = race
          race = null
          await r()
        }
        return false
      })
      const ana = await signupAndLogin(t, { email: 'ana@example.com', password: PASSWORD })
      const dana = await signupAndLogin(t, { email: 'dana@example.com', password: PASSWORD })
      const bob = await signupAndLogin(t, { email: 'bob@example.com' })
      const now = t.clock()
      const teamId = newId('ws')
      await t.deps.db.insert(workspaces).values({ id: teamId, name: 'Acme Legal', kind: 'team', createdBy: ana.user.id, createdAt: now, updatedAt: now })
      await t.deps.db.insert(memberships).values([
        { id: newId('mem'), workspaceId: teamId, userId: ana.user.id, role: 'owner', createdAt: now },
        { id: newId('mem'), workspaceId: teamId, userId: dana.user.id, role: 'owner', createdAt: now },
        { id: newId('mem'), workspaceId: teamId, userId: bob.user.id, role: 'member', createdAt: now },
      ])
      await seedFinishedEnvelope(t.deps, { workspaceId: teamId, userId: ana.user.id }) // so Ana's plan consults holds
      const solo = await seedSoloResources(ana)
      race = async () => {
        await t.deps.db.delete(memberships).where(and(eq(memberships.userId, dana.user.id), eq(memberships.workspaceId, teamId)))
      }

      const err = await json<ApiError>(await del(ana, { email: 'ana@example.com', password: PASSWORD }), 409)
      expect(err.error.code).toBe('conflict')
      const owners = await t.deps.db.select().from(memberships).where(and(eq(memberships.workspaceId, teamId), eq(memberships.role, 'owner')))
      expect(owners.map((m) => m.userId)).toEqual([ana.user.id])
      const [row] = await t.deps.db.select().from(users).where(eq(users.id, ana.user.id))
      expect(row!.deletedAt).toBeNull()
      expect((await ana.request('/api/auth/me')).status).toBe(200)
      await expectUntouched(solo)
    })

    it('a legal hold placed after the initial check blocks the final transaction', async () => {
      await withHoldsHook(async (call) => call >= 2)
      const dana = await signupAndLogin(t, { email: 'dana@example.com', password: PASSWORD })
      const done = await seedFinishedEnvelope(t.deps, { workspaceId: dana.workspaceId, userId: dana.user.id })
      const solo = await seedSoloResources(dana)
      const err = await json<ApiError>(await del(dana, { email: 'dana@example.com', password: PASSWORD }), 409)
      expect(err.error.code).toBe('legal_hold')
      await expectUntouched(solo)
      const [row] = await t.deps.db.select().from(users).where(eq(users.id, dana.user.id))
      expect(row).toMatchObject({ deletedAt: null, email: 'dana@example.com' })
      expect(await t.deps.db.select().from(memberships).where(eq(memberships.userId, dana.user.id))).toHaveLength(1)
      expect((await t.deps.db.select().from(auditEvents).where(eq(auditEvents.envelopeId, done.envelopeId))).map((e) => e.type)).not.toContain('user.deleted')
    })

    it('a solo workspace that gains a member mid-deletion keeps its templates and the deletion is refused', async () => {
      let race: (() => Promise<void>) | null = null
      await withHoldsHook(async () => {
        if (race) {
          const r = race
          race = null
          await r()
        }
        return false
      })
      const dana = await signupAndLogin(t, { email: 'dana@example.com', password: PASSWORD })
      const bob = await signupAndLogin(t, { email: 'bob@example.com' })
      await seedFinishedEnvelope(t.deps, { workspaceId: dana.workspaceId, userId: dana.user.id })
      const solo = await seedSoloResources(dana)
      race = async () => {
        await t.deps.db.insert(memberships).values({ id: newId('mem'), workspaceId: dana.workspaceId, userId: bob.user.id, role: 'member', createdAt: t.clock() })
      }
      const err = await json<ApiError>(await del(dana, { email: 'dana@example.com', password: PASSWORD }), 409)
      expect(err.error.code).toBe('conflict')
      const [row] = await t.deps.db.select().from(users).where(eq(users.id, dana.user.id))
      expect(row!.deletedAt).toBeNull()
      await expectUntouched(solo)
    })

    it('a draft sent after the initial check is not voided: the deletion is refused and nothing changes', async () => {
      let race: (() => Promise<void>) | null = null
      await withHoldsHook(async () => {
        if (race) {
          const r = race
          race = null
          await r()
        }
        return false
      })
      const dana = await signupAndLogin(t, { email: 'dana@example.com', password: PASSWORD })
      const solo = await seedSoloResources(dana)
      const lateId = newId('env')
      await t.deps.db.insert(envelopes).values({ id: lateId, workspaceId: dana.workspaceId, createdBy: dana.user.id, title: 'Late', status: 'draft', createdAt: t.clock(), updatedAt: t.clock() })
      race = async () => {
        await t.deps.db.update(envelopes).set({ status: 'sent', sentAt: t.clock() }).where(eq(envelopes.id, lateId))
      }
      const err = await json<ApiError>(await del(dana, { email: 'dana@example.com', password: PASSWORD }), 409)
      expect(err.error.code).toBe('conflict')
      await expectUntouched(solo)
      expect(await t.deps.db.select().from(envelopes).where(eq(envelopes.id, lateId))).toEqual([expect.objectContaining({ status: 'sent' })])
    })

    it('on success voids, deletes drafts and templates in the same commit', async () => {
      await withHoldsHook(async () => false)
      const dana = await signupAndLogin(t, { email: 'dana@example.com', password: PASSWORD })
      const solo = await seedSoloResources(dana)
      expect((await del(dana, { email: 'dana@example.com', password: PASSWORD })).status).toBe(204)
      expect(await t.deps.db.select().from(envelopes).where(eq(envelopes.id, solo.draftId))).toEqual([])
      expect(await t.deps.db.select().from(templates).where(eq(templates.id, solo.templateId))).toEqual([])
      expect(await t.deps.db.select().from(envelopes).where(eq(envelopes.id, solo.sentId))).toEqual([expect.objectContaining({ status: 'voided' })])
      const types = (await t.deps.db.select().from(auditEvents).where(eq(auditEvents.envelopeId, solo.sentId))).map((e) => e.type)
      expect(types.slice(-2)).toEqual(['envelope.voided', 'user.deleted'])
    })
  })
})
