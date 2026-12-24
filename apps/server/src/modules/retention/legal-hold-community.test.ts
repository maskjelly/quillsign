import type { ApiError, EnvelopeRetention } from '@quillsign/core'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { signupAndLogin } from '../../testing/auth'
import { seedFinishedEnvelope } from '../../testing/envelopes'
import { createTestApp, seedUser, type TestApp } from '../../testing/index'
import { createDraft, json, uploadFixture } from '../envelopes/test-support'
import { retentionPurges } from './schema'
import { storedLegalHolds } from './holds'
import { runRetention } from './job'
import { DAY_MS, legalHoldsFor } from './service'

// Task #190: legal holds stored by ee (table legal_holds) stay binding when ee is NOT loaded (license lapsed,
// ee/ removed). These tests run the community server only (no plugins) and write hold rows the way ee does.

let t: TestApp
afterEach(async () => {
  await t?.close()
})

/** The ee table as ee/server/src/retention/schema.ts creates it (left behind when ee is no longer loaded). */
async function createHoldTable(app: TestApp) {
  await app.deps.db.run(
    sql.raw(`CREATE TABLE legal_holds (
      id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, envelope_id text NOT NULL, reason text NOT NULL,
      placed_at integer NOT NULL, placed_by_id text, placed_by_label text NOT NULL,
      released_at integer, released_by_id text, released_by_label text, release_reason text)`),
  )
}

async function placeHold(app: TestApp, input: { id: string; workspaceId: string; envelopeId: string; placedAt?: Date }) {
  const placedAt = (input.placedAt ?? app.clock()).getTime()
  await app.deps.db.run(sql`INSERT INTO legal_holds (id, workspace_id, envelope_id, reason, placed_at, placed_by_id, placed_by_label)
    VALUES (${input.id}, ${input.workspaceId}, ${input.envelopeId}, 'Matter 42', ${placedAt}, NULL, 'Legal team')`)
}

async function releaseHold(app: TestApp, id: string) {
  await app.deps.db.run(sql`UPDATE legal_holds SET released_at = ${app.clock().getTime()}, released_by_label = 'Legal team' WHERE id = ${id}`)
}

describe('legal holds without ee (task #190)', () => {
  it('no legal_holds table: nothing is held', async () => {
    t = await createTestApp()
    expect(t.deps.hooks.retention).toBeUndefined()
    expect(await storedLegalHolds(t.deps.db, ['env_a'])).toEqual(new Map())
    expect(await legalHoldsFor(t.deps, t.deps.db, ['env_a'])).toEqual(new Map())
  })

  it('reads only active holds, earliest first, for the asked envelopes', async () => {
    t = await createTestApp()
    await createHoldTable(t)
    await placeHold(t, { id: 'lgh_b', workspaceId: 'ws_1', envelopeId: 'env_a', placedAt: new Date('2026-12-02T00:00:00Z') })
    await placeHold(t, { id: 'lgh_a', workspaceId: 'ws_1', envelopeId: 'env_a', placedAt: new Date('2026-12-01T00:00:00Z') })
    await placeHold(t, { id: 'lgh_c', workspaceId: 'ws_1', envelopeId: 'env_b' })
    await releaseHold(t, 'lgh_c')
    await placeHold(t, { id: 'lgh_d', workspaceId: 'ws_1', envelopeId: 'env_other' })

    const holds = await legalHoldsFor(t.deps, t.deps.db, ['env_a', 'env_b', 'env_a'])
    expect([...holds.keys()]).toEqual(['env_a'])
    expect(holds.get('env_a')).toEqual({
      id: 'lgh_a',
      envelopeId: 'env_a',
      reason: 'Matter 42',
      placedAt: new Date('2026-12-01T00:00:00Z'),
      placedBy: { id: null, label: 'Legal team' },
    })
  })

  it('blocks deleting a held draft and removing its documents (409 legal_hold); release unblocks', async () => {
    t = await createTestApp()
    const dana = await signupAndLogin(t, { email: 'dana@example.com' })
    const draft = await createDraft(dana)
    const doc = await uploadFixture(t, dana, draft.id)
    await createHoldTable(t)
    await placeHold(t, { id: 'lgh_1', workspaceId: dana.workspaceId, envelopeId: draft.id })

    const delDoc = await json<ApiError>(await dana.request(`/api/envelopes/${draft.id}/documents/${doc.id}`, { method: 'DELETE' }), 409)
    expect(delDoc.error.code).toBe('legal_hold')
    const delEnv = await json<ApiError>(await dana.request(`/api/envelopes/${draft.id}`, { method: 'DELETE' }), 409)
    expect(delEnv.error.code).toBe('legal_hold')
    expect((await dana.request(`/api/envelopes/${draft.id}`)).status).toBe(200)

    await releaseHold(t, 'lgh_1')
    expect((await dana.request(`/api/envelopes/${draft.id}/documents/${doc.id}`, { method: 'DELETE' })).status).toBe(200)
    expect((await dana.request(`/api/envelopes/${draft.id}`, { method: 'DELETE' })).status).toBe(204)
  })

  it('the plan-default retention purge skips held envelopes, reports them held, and purges after release', async () => {
    t = await createTestApp({ mode: 'cloud', retentionWarningDays: 0 }) // Free plan: 365 days
    const u = await seedUser(t.deps)
    const start = t.clock()
    const held = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, finishedAt: start })
    const free = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, finishedAt: start })
    await createHoldTable(t)
    await placeHold(t, { id: 'lgh_1', workspaceId: u.workspaceId, envelopeId: held.envelopeId })

    const view = await json<EnvelopeRetention>(await t.request(`/api/envelopes/${held.envelopeId}/retention`, { headers: u.headers() }), 200)
    expect(view).toMatchObject({ state: 'held', purgeAfter: null, legalHold: { id: 'lgh_1', reason: 'Matter 42' } })

    t.clock.set(new Date(start.getTime() + 400 * DAY_MS)) // sessions expire on this jump: views are read before it
    const r = await runRetention(t.deps)
    expect(r.purged.map((p) => p.envelopeId)).toEqual([free.envelopeId])
    expect(r.held).toEqual([held.envelopeId])
    for (const key of held.keys) expect(await t.deps.storage.get(key)).toBeInstanceOf(Uint8Array)

    await releaseHold(t, 'lgh_1')
    expect((await runRetention(t.deps)).purged.map((p) => p.envelopeId)).toEqual([held.envelopeId])
    expect((await t.deps.db.select().from(retentionPurges)).map((p) => p.envelopeId).sort()).toEqual([free.envelopeId, held.envelopeId].sort())
  })
})
