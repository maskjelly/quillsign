import type { AuditTrail, SignerView, SubmitSigningResponse } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { and, eq, max } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { retryPendingCompletions } from '../completion/jobs'
import { envelopes } from '../envelopes/schema'
import { createDraft, json, readyDraft, send, signer, TINY_PNG, tokenFor } from '../envelopes/test-support'
import { auditEvents, auditHeads } from './schema'
import { AuditIntegrityError, certifiedEvents, NO_REQUEST, recordEvent, runInTx, SYSTEM_ACTOR, type VerifiedAuditTrail } from './service'

// Hash-chained audit trail (ARCHITECTURE §7): append-only, per-envelope seq, tamper evident.

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

describe('audit trail', () => {
  it('chains events with seq 1..n from the genesis hash and records request metadata', async () => {
    const env = await createDraft(dana)
    for (let i = 0; i < 3; i++) {
      await runInTx(t.deps.db, (tx) => recordEvent(t.deps, tx, { envelopeId: env.id, type: 'document.downloaded', actor: SYSTEM_ACTOR, meta: NO_REQUEST, data: { n: i } }))
    }
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`, { headers: { 'user-agent': 'TestAgent/1.0' } }), 200)
    expect(trail.events.map((e) => e.seq)).toEqual([1, 2, 3, 4])
    expect(trail.events[0]!.prevHash).toBe('0'.repeat(64))
    for (let i = 1; i < trail.events.length; i++) expect(trail.events[i]!.prevHash).toBe(trail.events[i - 1]!.hash)
    const head = trail.events[3]!.hash
    expect(trail.chain).toEqual({ valid: true, consistent: true, complete: true, brokenAtSeq: null, headHash: head, recordedHead: { seq: 4, hash: head } })
    expect(trail.events[0]!.createdAt).toBe('2026-12-24T10:00:00.000Z')
  })

  it('detects tampering with a stored event', async () => {
    const env = await createDraft(dana)
    await runInTx(t.deps.db, (tx) => recordEvent(t.deps, tx, { envelopeId: env.id, type: 'envelope.voided', actor: SYSTEM_ACTOR, meta: NO_REQUEST, data: { reason: 'original' } }))
    await t.deps.db.update(auditEvents).set({ data: { reason: 'rewritten' } }).where(eq(auditEvents.seq, 2))
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.chain).toMatchObject({ valid: false, brokenAtSeq: 2 })
  })

  it('never forks the chain under concurrent writers', async () => {
    const env = await createDraft(dana)
    await Promise.all(
      Array.from({ length: 8 }, (_, n) =>
        runInTx(t.deps.db, (tx) => recordEvent(t.deps, tx, { envelopeId: env.id, type: 'document.downloaded', actor: SYSTEM_ACTOR, meta: NO_REQUEST, data: { n } })),
      ),
    )
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(trail.chain.valid).toBe(true)
    const [head] = await t.deps.db.select().from(auditHeads).where(eq(auditHeads.envelopeId, env.id))
    expect(head).toMatchObject({ seq: 9, hash: trail.events[8]!.hash })
  })

  it('queues concurrent appends behind the write gate: each transaction runs once, no clash or busy retries (#193)', async () => {
    const envs = [await createDraft(dana), await createDraft(dana, 'NDA')]
    const perEnvelope = 15
    let attempts = 0
    await Promise.all([
      ...Array.from({ length: perEnvelope * envs.length }, (_, n) =>
        runInTx(t.deps.db, async (tx) => {
          attempts++
          // Yield between BEGIN and the chain-head read so un-queued transactions would interleave here.
          await new Promise((r) => setImmediate(r))
          await recordEvent(t.deps, tx, { envelopeId: envs[n % envs.length]!.id, type: 'document.downloaded', actor: SYSTEM_ACTOR, meta: NO_REQUEST, data: { n } })
        }),
      ),
      // Plain writes outside any transaction compete for the same gate.
      ...envs.map((e) => t.deps.db.update(envelopes).set({ updatedAt: new Date() }).where(eq(envelopes.id, e.id))),
    ])
    // runInTx re-runs its callback on a seq clash or SQLITE_BUSY; one attempt each means none was needed.
    expect(attempts).toBe(perEnvelope * envs.length)
    for (const env of envs) {
      const trail = await json<VerifiedAuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`), 200)
      expect(trail.events.map((e) => e.seq)).toEqual(Array.from({ length: perEnvelope + 1 }, (_, i) => i + 1))
      expect(trail.chain).toMatchObject({ valid: true, consistent: true, complete: true, recordedHead: { seq: perEnvelope + 1 } })
    }
  })

  it("is private to the envelope's workspace", async () => {
    const env = await createDraft(dana)
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    expect((await eve.request(`/api/envelopes/${env.id}/audit`)).status).toBe(404)
    expect((await t.request(`/api/envelopes/${env.id}/audit`)).status).toBe(401)
  })

  describe('completeness against the recorded head (#87)', () => {
    async function chainOf(n: number) {
      const env = await createDraft(dana) // envelope.created = seq 1
      for (let i = 0; i < n; i++) {
        await runInTx(t.deps.db, (tx) => recordEvent(t.deps, tx, { envelopeId: env.id, type: 'document.downloaded', actor: SYSTEM_ACTOR, meta: NO_REQUEST, data: { n: i } }))
      }
      return env.id
    }
    const trailOf = async (id: string) => json<VerifiedAuditTrail>(await dana.request(`/api/envelopes/${id}/audit`), 200)
    const dropSeq = (id: string, seq: number) => t.deps.db.delete(auditEvents).where(and(eq(auditEvents.envelopeId, id), eq(auditEvents.seq, seq)))
    const setSeq = (id: string, from: number, to: number) =>
      t.deps.db.update(auditEvents).set({ seq: to }).where(and(eq(auditEvents.envelopeId, id), eq(auditEvents.seq, from)))

    it('rejects a history that lost its final events, although the remaining prefix still hash-chains', async () => {
      const id = await chainOf(4) // seq 1..5
      await dropSeq(id, 5)
      await dropSeq(id, 4)
      const trail = await trailOf(id)
      expect(trail.events.map((e) => e.seq)).toEqual([1, 2, 3])
      expect(trail.chain).toMatchObject({ valid: false, consistent: true, complete: false, brokenAtSeq: 4, recordedHead: { seq: 5 } })
      await expect(certifiedEvents(t.deps.db, id)).rejects.toBeInstanceOf(AuditIntegrityError)
      await expect(certifiedEvents(t.deps.db, id)).rejects.toThrow(/incomplete \(event #4\)/)

      // A later append continues from the recorded head, so the lost tail stays a visible gap.
      await runInTx(t.deps.db, (tx) => recordEvent(t.deps, tx, { envelopeId: id, type: 'envelope.voided', actor: SYSTEM_ACTOR, meta: NO_REQUEST, data: {} }))
      const after = await trailOf(id)
      expect(after.events.map((e) => e.seq)).toEqual([1, 2, 3, 6])
      expect(after.chain).toMatchObject({ valid: false, consistent: false, brokenAtSeq: 6 })
    })

    it('rejects a history with a deleted middle event', async () => {
      const id = await chainOf(3) // seq 1..4
      await dropSeq(id, 2)
      const trail = await trailOf(id)
      expect(trail.chain).toMatchObject({ valid: false, consistent: false, brokenAtSeq: 3 })
      await expect(certifiedEvents(t.deps.db, id)).rejects.toThrow(/does not hash-chain \(event #3\)/)
    })

    it('rejects reordered events', async () => {
      const id = await chainOf(3) // seq 1..4
      await setSeq(id, 2, -1)
      await setSeq(id, 3, 2)
      await setSeq(id, -1, 3)
      const trail = await trailOf(id)
      expect(trail.events.map((e) => e.seq)).toEqual([1, 2, 3, 4])
      expect(trail.chain).toMatchObject({ valid: false, consistent: false, brokenAtSeq: 2 })
      await expect(certifiedEvents(t.deps.db, id)).rejects.toBeInstanceOf(AuditIntegrityError)
    })

    it('treats a history without a recorded head as unproven, and certifies an intact one up to its head', async () => {
      const id = await chainOf(2) // seq 1..3
      const events = await certifiedEvents(t.deps.db, id)
      const [head] = await t.deps.db.select().from(auditHeads).where(eq(auditHeads.envelopeId, id))
      expect(events.map((e) => e.seq)).toEqual([1, 2, 3])
      expect(events.at(-1)!.hash).toBe(head!.hash)

      await t.deps.db.delete(auditHeads).where(eq(auditHeads.envelopeId, id))
      expect((await trailOf(id)).chain).toMatchObject({ valid: false, consistent: true, complete: false, recordedHead: null })
    })

    it('refuses to complete an envelope whose audit chain is broken, and keeps refusing on retry', async () => {
      const { envelope } = await readyDraft(t, dana, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
      await send(dana, envelope.id)
      const token = await tokenFor(t, 'ana@example.com')
      await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
      const view = await json<SignerView>(await signer(t, token), 200)

      // Lose the newest event before the final signature.
      const [{ last }] = (await t.deps.db.select({ last: max(auditEvents.seq) }).from(auditEvents).where(eq(auditEvents.envelopeId, envelope.id))) as [{ last: number }]
      await dropSeq(envelope.id, last)

      const values = view.fields.filter((f) => f.mine && f.kind === 'name').map((f) => ({ fieldId: f.id, value: f.prefill ?? 'Ana Silva' }))
      const submit = { values, signature: { method: 'draw', imagePng: TINY_PNG }, timeZone: 'UTC' }
      const res = await json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: submit }), 200)
      expect(res.envelopeStatus).toBe('sent')

      await retryPendingCompletions(t.deps)
      const [row] = await t.deps.db.select().from(envelopes).where(eq(envelopes.id, envelope.id))
      expect(row).toMatchObject({ status: 'sent', completedFileId: null, certificateFileId: null, completedSha256: null })
      expect(await t.outbox({ kind: 'completed' })).toEqual([])
      const trail = await trailOf(envelope.id)
      expect(trail.chain).toMatchObject({ valid: false, consistent: false, brokenAtSeq: last + 1 })
      expect(trail.events.some((e) => e.type === 'envelope.completed')).toBe(false)
    })
  })
})
