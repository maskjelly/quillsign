import type { AuditTrail } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { createDraft, json } from '../envelopes/test-support'
import { auditEvents } from './schema'
import { NO_REQUEST, recordEvent, runInTx, SYSTEM_ACTOR } from './service'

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
    expect(trail.chain).toEqual({ valid: true, brokenAtSeq: null, headHash: trail.events[3]!.hash })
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
  })

  it("is private to the envelope's workspace", async () => {
    const env = await createDraft(dana)
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    expect((await eve.request(`/api/envelopes/${env.id}/audit`)).status).toBe(404)
    expect((await t.request(`/api/envelopes/${env.id}/audit`)).status).toBe(401)
  })
})
