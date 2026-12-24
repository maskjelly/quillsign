import type { ApiError, AuditTrail, Envelope, EnvelopeRetention, SignerView, SubmitSigningResponse, VerifyResult, WorkspaceRetention } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import type { LegalHoldInfo } from '../../platform/hooks'
import { loginAs, signupAndLogin, type SignedInUser } from '../../testing/auth'
import { seedFinishedEnvelope } from '../../testing/envelopes'
import { createTestApp, seedUser, type TestApp } from '../../testing/index'
import { users } from '../auth/schema'
import { createDraft, json, readyDraft, send, signer, TINY_PNG, tokenFor } from '../envelopes/test-support'
import { fields } from '../envelopes/schema'
import { files } from '../files/schema'
import { runRetention } from './job'
import { retentionPurges, retentionWarnings } from './schema'
import { DAY_MS } from './service'

// Document retention (task #100, decision commercial:retention): plan default purge job with warning mail,
// tombstones, dry run, legal-hold hook, idempotency. Time is driven by the fake clock.

let t: TestApp
afterEach(async () => {
  await t?.close()
})

const at = (iso: string) => new Date(iso)

async function cloudApp() {
  t = await createTestApp({ mode: 'cloud' }) // no subscription = Free plan: retention_days 365
  return t
}

async function signAs(token: string): Promise<SubmitSigningResponse> {
  await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
  const view = await json<SignerView>(await signer(t, token), 200)
  const values = view.fields
    .filter((f) => f.mine && (f.kind === 'text' || f.kind === 'checkbox' || f.kind === 'name'))
    .map((f) => ({ fieldId: f.id, value: f.kind === 'checkbox' ? 'true' : f.kind === 'name' ? (f.prefill ?? 'Ana') : 'Private note' }))
  return json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: { values, signature: { method: 'draw', imagePng: TINY_PNG }, timeZone: 'UTC' } }), 200)
}

async function verifiedSender(): Promise<SignedInUser> {
  const dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
  await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, dana.user.id))
  return dana
}

const getRetention = async (u: SignedInUser, envelopeId: string) => json<EnvelopeRetention>(await u.request(`/api/envelopes/${envelopeId}/retention`), 200)

describe('plan retention (Free: 365 days), end to end', () => {
  it('warns the sender 30 days ahead, purges the files on the day, keeps hashes + audit, and verify still answers', async () => {
    await cloudApp()
    let dana = await verifiedSender()
    // Sessions expire after 30 idle days: sign in again after each clock jump.
    const jump = async (d: Date) => {
      t.clock.set(d)
      dana = await loginAs(t, 'dana@example.com', dana.password)
    }
    const { envelope, doc } = await readyDraft(t, dana, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    expect((await signAs(await tokenFor(t, 'ana@example.com'))).envelopeStatus).toBe('completed')
    const done = await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)
    const completedAt = at(done.completedAt!)

    const ws = await json<WorkspaceRetention>(await dana.request('/api/retention'), 200)
    expect(ws).toMatchObject({ retentionDays: 365, source: 'plan', planRetentionDays: 365, warningDays: 30, canSetPolicy: false, canPlaceLegalHold: false })
    const scheduled = await getRetention(dana, envelope.id)
    expect(scheduled).toMatchObject({ state: 'scheduled', retentionDays: 365, purgeAfter: new Date(completedAt.getTime() + 365 * DAY_MS).toISOString(), legalHold: null })

    // Day 334: outside the warning window -> nothing.
    await jump(new Date(completedAt.getTime() + 334 * DAY_MS))
    expect(await runRetention(t.deps)).toMatchObject({ warned: [], purged: [] })

    // Day 335: one warning mail to the sender, nothing purged; a second run does not mail again.
    await jump(new Date(completedAt.getTime() + 335 * DAY_MS))
    const r1 = await runRetention(t.deps)
    expect(r1.warned).toEqual([{ envelopeId: envelope.id, workspaceId: dana.workspaceId, purgeAfter: new Date(completedAt.getTime() + 365 * DAY_MS).toISOString() }])
    expect(r1.purged).toEqual([])
    const mails = await t.outbox({ kind: 'retention_warning' })
    expect(mails).toHaveLength(1)
    expect(mails[0]!.to).toBe('dana@example.com')
    expect(mails[0]!.meta.links[`envelope:${envelope.id}`]).toBe(`http://localhost:5173/envelopes/${envelope.id}`)
    expect(mails[0]!.subject).toContain('will be deleted on')
    expect((await runRetention(t.deps)).warned).toEqual([])
    expect(await t.outbox({ kind: 'retention_warning' })).toHaveLength(1)
    expect((await getRetention(dana, envelope.id)).warnedAt).not.toBeNull()

    // Day 364: still kept.
    await jump(new Date(completedAt.getTime() + 364 * DAY_MS))
    expect((await runRetention(t.deps)).purged).toEqual([])
    expect((await dana.request(`/api/envelopes/${envelope.id}/completed`)).status).toBe(200)
    const anaDone = await tokenFor(t, 'ana@example.com', 'completed')
    const kept = await json<SignerView>(await signer(t, anaDone), 200)
    expect(kept.downloads).toEqual({ completed: true, certificate: true })
    expect(kept.filesPurgedAt).toBeNull()

    // Day 365: purged.
    await jump(new Date(completedAt.getTime() + 365 * DAY_MS))
    const r2 = await runRetention(t.deps)
    expect(r2.purged).toEqual([{ envelopeId: envelope.id, workspaceId: dana.workspaceId }])
    expect(r2.errors).toEqual([])

    // Downloads answer 410 document_purged (sender + signer); the envelope record stays readable.
    const gone = await json<ApiError>(await dana.request(`/api/envelopes/${envelope.id}/completed`), 410)
    expect(gone.error.code).toBe('document_purged')
    expect((await dana.request(`/api/envelopes/${envelope.id}/certificate`)).status).toBe(410)
    expect((await dana.request(`/api/envelopes/${envelope.id}/documents/${doc.id}/file`)).status).toBe(410)
    expect((await dana.request(`/api/envelopes/${envelope.id}/documents/${doc.id}/preview`)).status).toBe(410)
    expect((await signer(t, anaDone, '/completed')).status).toBe(410)
    // The signer page offers no dead download buttons: downloads are off and filesPurgedAt says why (#162).
    const purgedView = await json<SignerView>(await signer(t, anaDone), 200)
    expect(purgedView.state).toBe('envelope_completed')
    expect(purgedView.downloads).toEqual({ completed: false, certificate: false })
    expect(purgedView.filesPurgedAt).toBe(t.clock().toISOString())
    const after = await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)
    expect(after.completedSha256).toBe(done.completedSha256)
    expect(after.signatures).toEqual([])
    expect(after.fields.every((f) => f.value === null)).toBe(true)

    // Blobs are gone from storage; file rows keep their hashes.
    const fileRows = await t.deps.db.select().from(files)
    expect(fileRows.length).toBeGreaterThanOrEqual(4)
    for (const f of fileRows) {
      expect(f.purgedAt).toEqual(t.clock())
      await expect(t.deps.storage.get(f.storageKey)).rejects.toBeTruthy()
    }

    // Tombstone manifest with hashes.
    const ret = await getRetention(dana, envelope.id)
    expect(ret.state).toBe('purged')
    expect(ret.purgedAt).toBe(t.clock().toISOString())
    expect(ret.purgedFiles.map((f) => f.kind)).toEqual(['original', 'completed', 'certificate', 'signature'])
    expect(ret.purgedFiles[0]).toMatchObject({ sha256: doc.sha256, documentId: doc.id, filename: doc.filename })
    expect(ret.purgedFiles[1]!.sha256).toBe(done.completedSha256)

    // Audit trail: purge event appended, chain still valid.
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelope.id}/audit`), 200)
    expect(trail.chain.valid).toBe(true)
    const purgeEvent = trail.events.at(-1)!
    expect(purgeEvent).toMatchObject({ type: 'envelope.files_purged', actor: { type: 'system' }, data: { source: 'plan', retentionDays: 365 } })

    // Verify: still a match, now with filesPurgedAt.
    const v = await json<VerifyResult>(await t.request('/api/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sha256: done.completedSha256 }) }), 200)
    expect(v).toMatchObject({ match: 'completed', envelopeId: envelope.id, status: 'completed', filesPurgedAt: t.clock().toISOString() })
    const vOrig = await json<VerifyResult>(await t.request('/api/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sha256: doc.sha256 }) }), 200)
    expect(vOrig).toMatchObject({ match: 'original', filesPurgedAt: t.clock().toISOString() })

    // Idempotent: another run later changes nothing and adds no audit event.
    t.clock.advance(DAY_MS)
    expect(await runRetention(t.deps)).toMatchObject({ warned: [], purged: [], blobRetries: 0 })
    const trail2 = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelope.id}/audit`), 200)
    expect(trail2.events).toHaveLength(trail.events.length)
  })
})

describe('retention job rules', () => {
  it('never purges before the date in the warning: an envelope found overdue gets warningDays notice first', async () => {
    await cloudApp()
    const u = await seedUser(t.deps)
    const finished = t.clock()
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, finishedAt: finished })
    t.clock.set(new Date(finished.getTime() + 500 * DAY_MS)) // long overdue (e.g. plan just changed)
    const now = t.clock()
    const r1 = await runRetention(t.deps)
    expect(r1.warned).toEqual([{ envelopeId: e.envelopeId, workspaceId: u.workspaceId, purgeAfter: new Date(now.getTime() + 30 * DAY_MS).toISOString() }])
    expect(r1.purged).toEqual([])
    t.clock.set(new Date(now.getTime() + 29 * DAY_MS))
    expect((await runRetention(t.deps)).purged).toEqual([])
    t.clock.set(new Date(now.getTime() + 30 * DAY_MS))
    expect((await runRetention(t.deps)).purged).toEqual([{ envelopeId: e.envelopeId, workspaceId: u.workspaceId }])
    const [field] = await t.deps.db.select().from(fields).where(eq(fields.envelopeId, e.envelopeId))
    expect(field!.value).toBeNull()
  })

  it('purges declined, voided and expired envelopes too, counted from when they finished; drafts and sent never', async () => {
    t = await createTestApp({ mode: 'cloud', retentionWarningDays: 0 })
    const u = await seedUser(t.deps)
    const start = t.clock()
    const declined = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, status: 'declined', finishedAt: start })
    const voided = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, status: 'voided', finishedAt: new Date(start.getTime() + 10 * DAY_MS) })
    const sent = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, status: 'sent', finishedAt: start })
    t.clock.set(new Date(start.getTime() + 365 * DAY_MS))
    const r = await runRetention(t.deps)
    expect(r.warned).toEqual([]) // warnings off
    expect(r.purged.map((p) => p.envelopeId)).toEqual([declined.envelopeId])
    t.clock.set(new Date(start.getTime() + 375 * DAY_MS))
    expect((await runRetention(t.deps)).purged.map((p) => p.envelopeId)).toEqual([voided.envelopeId])
    expect(await t.deps.storage.get(sent.keys[0]!)).toBeInstanceOf(Uint8Array)
    expect(await t.outbox({ kind: 'retention_warning' })).toEqual([])
  })

  it('dry run reports what would happen and changes nothing', async () => {
    t = await createTestApp({ mode: 'cloud', retentionWarningDays: 0 })
    const u = await seedUser(t.deps)
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId })
    t.clock.advance(400 * DAY_MS)
    const r = await runRetention(t.deps, { dryRun: true })
    expect(r).toMatchObject({ dryRun: true, purged: [{ envelopeId: e.envelopeId, workspaceId: u.workspaceId }] })
    expect(await t.deps.db.select().from(retentionPurges)).toEqual([])
    for (const key of e.keys) expect(await t.deps.storage.get(key)).toBeInstanceOf(Uint8Array)

    // Also from config (RETENTION_DRY_RUN=1) and with warnings: no mail, no warning rows.
    const t2 = await createTestApp({ mode: 'cloud', retentionDryRun: true })
    try {
      const u2 = await seedUser(t2.deps)
      await seedFinishedEnvelope(t2.deps, { workspaceId: u2.workspaceId, userId: u2.userId })
      t2.clock.advance(400 * DAY_MS)
      const r2 = await runRetention(t2.deps)
      expect(r2.dryRun).toBe(true)
      expect(r2.warned).toHaveLength(1)
      expect(await t2.outbox({ kind: 'retention_warning' })).toEqual([])
      expect(await t2.deps.db.select().from(retentionWarnings)).toEqual([])
    } finally {
      await t2.close()
    }
  })

  it('self-hosted Community keeps everything (no retention limit)', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, finishedAt: new Date(t.clock().getTime() - 5000 * DAY_MS) })
    expect(await runRetention(t.deps)).toMatchObject({ warned: [], purged: [] })
    const ret = await json<EnvelopeRetention>(await t.request(`/api/envelopes/${e.envelopeId}/retention`, { headers: u.headers() }), 200)
    expect(ret).toMatchObject({ state: 'retained', retentionDays: null, purgeAfter: null })
    const ws = await json<WorkspaceRetention>(await t.request('/api/retention', { headers: u.headers() }), 200)
    expect(ws).toMatchObject({ retentionDays: null, source: 'plan', planRetentionDays: null })
  })

  it('one digest mail per sender; a failed mail is not recorded and is retried, and the purge waits for it', async () => {
    await cloudApp()
    const u = await seedUser(t.deps, { email: 'sender@example.com' })
    const a = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, title: 'NDA' })
    const b = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, title: 'Lease' })
    t.clock.advance(400 * DAY_MS)
    const send = t.deps.mailer.send.bind(t.deps.mailer)
    t.deps.mailer.send = async () => {
      throw new Error('smtp down')
    }
    const r1 = await runRetention(t.deps)
    expect(r1.warned).toEqual([])
    expect(await t.deps.db.select().from(retentionWarnings)).toEqual([])
    t.deps.mailer.send = send
    t.clock.advance(31 * DAY_MS) // even much later: no purge without a warning
    const r2 = await runRetention(t.deps)
    expect(r2.purged).toEqual([])
    expect(r2.warned.map((w) => w.envelopeId).sort()).toEqual([a.envelopeId, b.envelopeId].sort())
    const mails = await t.outbox({ kind: 'retention_warning', to: 'sender@example.com' })
    expect(mails).toHaveLength(1)
    expect(mails[0]!.subject).toBe('2 documents will be deleted from Quillsign soon')
    expect(mails[0]!.text).toContain('"NDA"')
    expect(mails[0]!.text).toContain('"Lease"')
  })

  it('a closed account (deleted_at set) gets no retention mail, but the warning is recorded so the purge proceeds (task #202)', async () => {
    await cloudApp()
    const u = await seedUser(t.deps, { email: 'gone@example.com' })
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, title: 'NDA' })
    await t.deps.db.update(users).set({ email: `deleted-${u.userId}@deleted.invalid`, deletedAt: t.clock() }).where(eq(users.id, u.userId))
    t.clock.advance(335 * DAY_MS)
    const r = await runRetention(t.deps)
    expect(r.warned.map((w) => w.envelopeId)).toEqual([e.envelopeId])
    expect(await t.outbox({ kind: 'retention_warning' })).toEqual([])
    expect(await t.deps.db.select().from(retentionWarnings)).toHaveLength(1)
  })

  it('retries blob deletes that failed during a purge', async () => {
    t = await createTestApp({ mode: 'cloud', retentionWarningDays: 0 })
    const u = await seedUser(t.deps)
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId })
    t.clock.advance(366 * DAY_MS)
    const del = t.deps.storage.delete.bind(t.deps.storage)
    let fail = true
    t.deps.storage.delete = async (key) => {
      if (fail && key.startsWith('completed/')) throw new Error('disk busy')
      return del(key)
    }
    expect((await runRetention(t.deps)).purged).toHaveLength(1)
    const [row] = await t.deps.db.select().from(retentionPurges)
    expect(row!.blobsDeletedAt).toBeNull()
    expect(row!.pendingKeys).toEqual([`completed/${e.envelopeId}.pdf`])
    fail = false
    expect((await runRetention(t.deps)).blobRetries).toBe(1)
    const [row2] = await t.deps.db.select().from(retentionPurges)
    expect(row2!.blobsDeletedAt).not.toBeNull()
    for (const key of e.keys) await expect(del(key).then(() => t.deps.storage.get(key))).rejects.toBeTruthy()
  })
})

describe('retention hook (ee policies + legal hold seam)', () => {
  function installHook(opts: { days?: number | null; held?: Set<string> }) {
    const held = opts.held ?? new Set<string>()
    t.deps.hooks.retention = {
      rule: async (_ws, plan) => (opts.days === undefined ? plan : { days: opts.days, source: 'policy' }),
      legalHolds: async (_db, ids) => {
        const m = new Map<string, LegalHoldInfo>()
        for (const id of ids) {
          if (held.has(id)) m.set(id, { id: 'lgh_1', envelopeId: id, reason: 'Matter 42', placedAt: new Date('2026-12-01T00:00:00Z'), placedBy: { id: null, label: 'Legal' } })
        }
        return m
      },
    }
    return held
  }

  it('a policy window replaces the plan default; a legal hold blocks purge and forgets the warning', async () => {
    t = await createTestApp({ mode: 'cloud', retentionWarningDays: 5 })
    const u = await seedUser(t.deps)
    const start = t.clock()
    const kept = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId })
    const held = installHook({ days: 10 })

    t.clock.set(new Date(start.getTime() + 5 * DAY_MS))
    expect((await runRetention(t.deps)).warned).toHaveLength(1)
    const ret = await json<EnvelopeRetention>(await t.request(`/api/envelopes/${kept.envelopeId}/retention`, { headers: u.headers() }), 200)
    expect(ret).toMatchObject({ state: 'scheduled', source: 'policy', retentionDays: 10 })

    held.add(kept.envelopeId)
    t.clock.set(new Date(start.getTime() + 20 * DAY_MS))
    const r = await runRetention(t.deps)
    expect(r.purged).toEqual([])
    expect(r.held).toEqual([kept.envelopeId])
    expect(await t.deps.db.select().from(retentionWarnings)).toEqual([]) // forgotten while held
    const heldView = await json<EnvelopeRetention>(await t.request(`/api/envelopes/${kept.envelopeId}/retention`, { headers: u.headers() }), 200)
    expect(heldView).toMatchObject({ state: 'held', purgeAfter: null, legalHold: { reason: 'Matter 42' } })

    // Released: a fresh warning first, then the purge.
    held.delete(kept.envelopeId)
    expect((await runRetention(t.deps)).warned).toHaveLength(1)
    t.clock.advance(5 * DAY_MS)
    expect((await runRetention(t.deps)).purged).toHaveLength(1)
  })

  it('a legal hold blocks deleting a draft (409 legal_hold)', async () => {
    t = await createTestApp()
    const dana = await signupAndLogin(t, { email: 'dana@example.com' })
    const draft = await createDraft(dana)
    const held = installHook({})
    held.add(draft.id)
    const res = await json<ApiError>(await dana.request(`/api/envelopes/${draft.id}`, { method: 'DELETE' }), 409)
    expect(res.error.code).toBe('legal_hold')
    held.delete(draft.id)
    expect((await dana.request(`/api/envelopes/${draft.id}`, { method: 'DELETE' })).status).toBe(204)
  })

  it('a hook returning a nonsense window never purges', async () => {
    t = await createTestApp({ mode: 'cloud', retentionWarningDays: 0 })
    const u = await seedUser(t.deps)
    await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId })
    installHook({ days: 0 })
    t.clock.advance(1000 * DAY_MS)
    expect((await runRetention(t.deps)).purged).toEqual([])
  })
})

describe('POST /api/retention/run', () => {
  it('instance admins only (session), dry run by request', async () => {
    t = await createTestApp({ mode: 'cloud', retentionWarningDays: 0 })
    const admin = await seedUser(t.deps, { isInstanceAdmin: true })
    const member = await seedUser(t.deps)
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: member.workspaceId, userId: member.userId, finishedAt: new Date(t.clock().getTime() - 400 * DAY_MS) })
    const post = (u: typeof admin, body: unknown) =>
      t.request('/api/retention/run', { method: 'POST', headers: u.headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) })
    expect((await post(member, { dryRun: true })).status).toBe(403)
    const dry = await json<{ dryRun: boolean; purged: unknown[] }>(await post(admin, { dryRun: true }), 200)
    expect(dry).toMatchObject({ dryRun: true, purged: [{ envelopeId: e.envelopeId }] })
    expect(await t.deps.db.select().from(retentionPurges)).toEqual([])
    const real = await json<{ dryRun: boolean; purged: unknown[] }>(await post(admin, {}), 200)
    expect(real).toMatchObject({ dryRun: false, purged: [{ envelopeId: e.envelopeId }] })
  })

  it('envelope retention is 404 for other workspaces', async () => {
    t = await createTestApp({ mode: 'cloud' })
    const a = await seedUser(t.deps)
    const b = await seedUser(t.deps)
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: a.workspaceId, userId: a.userId })
    expect((await t.request(`/api/envelopes/${e.envelopeId}/retention`, { headers: b.headers() })).status).toBe(404)
  })
})
