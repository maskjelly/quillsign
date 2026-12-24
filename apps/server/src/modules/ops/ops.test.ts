import type { HealthResponse } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from '../../platform/config'
import type { LegalHoldInfo } from '../../platform/hooks'
import { createLogger } from '../../platform/logger'
import { seedFinishedEnvelope } from '../../testing/envelopes'
import { createTestApp, seedUser, type TestApp } from '../../testing/index'
import { envelopeCompletions } from '../completion/schema'
import { MAX_COMPLETION_ATTEMPTS } from '../completion/service'
import { envelopes, recipients } from '../envelopes/schema'
import { files } from '../files/schema'
import { envelopeIdOfKey, sweepOrphanBlobs } from './orphans'
import { checkStuckEnvelopes } from './stuck'
import type { AdminHealth, OrphanSweepReport } from './types'

// Task #194: stuck-completion detection and the orphan blob sweep. Time is driven by the fake clock; blob ages
// by explicit file mtimes.

let t: TestApp
afterEach(async () => {
  await t?.close()
})

const MIN = 60_000
const HOUR = 60 * MIN

function captureLogs(app: TestApp) {
  const lines: Record<string, unknown>[] = []
  app.deps.log = createLogger('debug', {}, (line) => void lines.push(JSON.parse(line) as Record<string, unknown>))
  return lines
}

async function json<T>(res: Response, status: number): Promise<T> {
  const body = await res.text()
  expect(res.status, body).toBe(status)
  return JSON.parse(body) as T
}

/** A `sent` envelope whose only signer signed at `signedAt` (completion has not published it). */
async function seedAllSigned(app: TestApp, u: { workspaceId: string; userId: string }, signedAt: Date) {
  const e = await seedFinishedEnvelope(app.deps, { workspaceId: u.workspaceId, userId: u.userId, status: 'sent', finishedAt: signedAt })
  await app.deps.db.update(recipients).set({ status: 'signed', signedAt }).where(eq(recipients.envelopeId, e.envelopeId))
  return e
}

describe('stuck envelopes', () => {
  it('reports envelopes signed by everyone but not completed after the threshold, with a reason each', async () => {
    t = await createTestApp({ stuckEnvelopeMinutes: 30 })
    const logs = captureLogs(t)
    const u = await seedUser(t.deps)
    const now = t.clock()
    const fresh = await seedAllSigned(t, u, new Date(now.getTime() - 10 * MIN))
    const pending = await seedAllSigned(t, u, new Date(now.getTime() - 45 * MIN))
    const gaveUp = await seedAllSigned(t, u, new Date(now.getTime() - 2 * HOUR))
    const integrity = await seedAllSigned(t, u, new Date(now.getTime() - 3 * HOUR))
    const running = await seedAllSigned(t, u, new Date(now.getTime() - 40 * MIN))
    // Not completing at all: a signer still to sign, and finished envelopes.
    await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, status: 'sent', finishedAt: new Date(now.getTime() - 5 * HOUR) })
    await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId, status: 'completed', finishedAt: new Date(now.getTime() - 5 * HOUR) })

    await t.deps.db.update(envelopes).set({ completionAttempts: MAX_COMPLETION_ATTEMPTS }).where(eq(envelopes.id, gaveUp.envelopeId))
    await t.deps.db.insert(envelopeCompletions).values([
      { envelopeId: integrity.envelopeId, failure: 'integrity', lastError: 'digest mismatch', createdAt: now, updatedAt: now },
      { envelopeId: running.envelopeId, leaseId: 'lease-1', leaseUntil: new Date(now.getTime() + 5 * MIN), createdAt: now, updatedAt: now },
    ])

    const report = await checkStuckEnvelopes(t.deps)
    expect(report.count).toBe(4)
    expect(report.thresholdMinutes).toBe(30)
    expect(report.byReason).toEqual({ retry_pending: 1, in_progress: 1, gave_up: 1, integrity_failed: 1 })
    expect(report.envelopes.map((e) => [e.envelopeId, e.reason])).toEqual([
      [integrity.envelopeId, 'integrity_failed'],
      [gaveUp.envelopeId, 'gave_up'],
      [pending.envelopeId, 'retry_pending'],
      [running.envelopeId, 'in_progress'],
    ])
    expect(report.envelopes.find((e) => e.envelopeId === fresh.envelopeId)).toBeUndefined()
    expect(report.envelopes[0]).toMatchObject({ stuckMinutes: 180, lastError: 'digest mismatch', workspaceId: u.workspaceId })
    expect(report.retried).toBe(0)

    const warnings = logs.filter((l) => l.event === 'ops.envelope_stuck')
    expect(warnings).toHaveLength(4)
    expect(warnings[0]).toMatchObject({ level: 'warn', envelopeId: integrity.envelopeId, reason: 'integrity_failed', thresholdMinutes: 30 })
  })

  it('retry nudges only envelopes completion may still attempt', async () => {
    t = await createTestApp({ stuckEnvelopeMinutes: 30 })
    const u = await seedUser(t.deps)
    const now = t.clock()
    const pending = await seedAllSigned(t, u, new Date(now.getTime() - HOUR))
    const gaveUp = await seedAllSigned(t, u, new Date(now.getTime() - HOUR))
    await t.deps.db.update(envelopes).set({ completionAttempts: MAX_COMPLETION_ATTEMPTS }).where(eq(envelopes.id, gaveUp.envelopeId))

    const report = await checkStuckEnvelopes(t.deps, { retry: true })
    expect(report.retried).toBe(1)
    const attempts = async (id: string) => (await t.deps.db.select().from(envelopes).where(eq(envelopes.id, id)))[0]!.completionAttempts
    expect(await attempts(pending.envelopeId)).toBe(1) // a completion attempt was claimed
    expect(await attempts(gaveUp.envelopeId)).toBe(MAX_COMPLETION_ATTEMPTS)
  })

  it('public /api/health carries only a boolean; GET /api/admin/health has the details for instance admins', async () => {
    t = await createTestApp({ stuckEnvelopeMinutes: 30 })
    const admin = await seedUser(t.deps, { isInstanceAdmin: true })
    const member = await seedUser(t.deps)

    const before = await json<HealthResponse>(await t.request('/api/health'), 200)
    expect(before.stuckEnvelopes).toBeUndefined() // no check has run yet

    await checkStuckEnvelopes(t.deps)
    expect((await json<HealthResponse>(await t.request('/api/health'), 200)).stuckEnvelopes).toBe(false)

    const e = await seedAllSigned(t, member, new Date(t.clock().getTime() - HOUR))
    await checkStuckEnvelopes(t.deps)
    const pub = await json<Record<string, unknown>>(await t.request('/api/health'), 200)
    expect(pub.stuckEnvelopes).toBe(true)
    expect(JSON.stringify(pub)).not.toContain(e.envelopeId)

    expect((await t.request('/api/admin/health')).status).toBe(401)
    expect((await t.request('/api/admin/health', { headers: member.headers() })).status).toBe(403)
    const detail = await json<AdminHealth>(await t.request('/api/admin/health', { headers: admin.headers() }), 200)
    expect(detail.stuckEnvelopes).toMatchObject({ count: 1, retried: 0, envelopes: [{ envelopeId: e.envelopeId, reason: 'retry_pending' }] })
    expect(detail.orphanSweep).toEqual({ intervalHours: 24, graceHours: 24, dryRun: true, lastRun: null })
    // The admin check is read-only.
    expect((await t.deps.db.select().from(envelopes).where(eq(envelopes.id, e.envelopeId)))[0]!.completionAttempts).toBe(0)
  })
})

describe('orphan blob sweep', () => {
  const root = () => path.join(t.dataDir, 'files')
  async function blob(key: string, ageMs: number) {
    const full = path.join(root(), key)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, `bytes of ${key}`)
    const at = new Date(t.clock().getTime() - ageMs)
    await utimes(full, at, at)
    return key
  }
  const exists = (key: string) => t.deps.storage.get(key).then(() => true, () => false)
  async function ageAll(keys: string[], ageMs: number) {
    const at = new Date(t.clock().getTime() - ageMs)
    for (const k of keys) await utimes(path.join(root(), k), at, at)
  }

  async function setup() {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    const kept = await seedFinishedEnvelope(t.deps, { workspaceId: u.workspaceId, userId: u.userId })
    await ageAll(kept.keys, 72 * HOUR)
    const orphans = {
      lostUpload: await blob('documents/env_gone/doc_1.pdf', 48 * HOUR),
      staleAttempt: await blob(`completed/${kept.envelopeId}/0b6c1d1e-attempt.pdf`, 48 * HOUR),
      tmp: await blob('signatures/env_gone/sig_1.png.123.456.tmp', 48 * HOUR),
      template: await blob('templates/tpl_gone/doc_1.pdf', 48 * HOUR),
    }
    const young = await blob('documents/env_new/doc_1.pdf', 2 * HOUR)
    const branding = await blob('branding/ws_1/logo-abc.png', 400 * HOUR)
    return { u, kept, orphans, young, branding }
  }

  it('dry run lists orphans and deletes nothing; a real run deletes only old unreferenced managed blobs', async () => {
    const { kept, orphans, young, branding } = await setup()
    const logs = captureLogs(t)

    const dry = await sweepOrphanBlobs(t.deps, { dryRun: true })
    expect(dry).toMatchObject({ dryRun: true, supported: true, orphanCount: 4, deleted: 0, aborted: null, errors: [] })
    expect(dry.orphans.map((o) => o.key).sort()).toEqual(Object.values(orphans).sort())
    expect(dry.skipped).toEqual({ young: 1, referenced: kept.keys.length, legalHold: 0, unmanaged: 1 })
    for (const k of Object.values(orphans)) expect(await exists(k)).toBe(true)
    expect(logs.filter((l) => l.event === 'ops.orphan_blob' && l.msg === 'orphan blob (dry run, kept)')).toHaveLength(4)

    const real = await sweepOrphanBlobs(t.deps, { dryRun: false })
    expect(real).toMatchObject({ dryRun: false, orphanCount: 4, deleted: 4 })
    for (const k of Object.values(orphans)) expect(await exists(k)).toBe(false)
    for (const k of [...kept.keys, young, branding]) expect(await exists(k)).toBe(true)
    expect(logs.find((l) => l.event === 'ops.orphan_sweep' && l.msg === 'orphan sweep finished' && l.deleted === 4)).toBeTruthy()

    // Idempotent: nothing left to do.
    expect((await sweepOrphanBlobs(t.deps, { dryRun: false })).orphanCount).toBe(0)
  })

  it('never deletes a blob named by a purged files row, or one of an envelope under legal hold', async () => {
    const { kept, orphans } = await setup()
    await t.deps.db.update(files).set({ purgedAt: t.clock() }).where(eq(files.storageKey, kept.keys[0]!))
    t.deps.hooks.retention = {
      rule: async (_ws, plan) => plan,
      legalHolds: async (_db, ids) => {
        const m = new Map<string, LegalHoldInfo>()
        for (const id of ids) {
          if (id === kept.envelopeId) m.set(id, { id: 'lgh_1', envelopeId: id, reason: 'Matter 42', placedAt: new Date('2026-12-01T00:00:00Z'), placedBy: { id: null, label: 'Legal' } })
        }
        return m
      },
    }
    const report = await sweepOrphanBlobs(t.deps, { dryRun: false })
    expect(report.skipped.legalHold).toBe(1)
    expect(await exists(orphans.staleAttempt)).toBe(true)
    expect(await exists(kept.keys[0]!)).toBe(true)
    expect(await exists(orphans.lostUpload)).toBe(false)
  })

  it('aborts without deleting when legal holds cannot be read', async () => {
    const { orphans } = await setup()
    t.deps.hooks.retention = {
      rule: async (_ws, plan) => plan,
      legalHolds: async () => {
        throw new Error('db down')
      },
    }
    const report = await sweepOrphanBlobs(t.deps, { dryRun: false })
    expect(report.deleted).toBe(0)
    expect(report.aborted).toMatch(/legal holds/i)
    for (const k of Object.values(orphans)) expect(await exists(k)).toBe(true)
  })

  it('does not follow symlinks and reports unsupported storage', async () => {
    t = await createTestApp()
    await mkdir(path.join(root(), 'documents', 'env_x'), { recursive: true })
    const outside = path.join(t.dataDir, 'outside.pdf')
    await writeFile(outside, 'not ours')
    await symlink(outside, path.join(root(), 'documents', 'env_x', 'doc.pdf'))
    const at = new Date(t.clock().getTime() - 100 * HOUR)
    await utimes(outside, at, at)
    const report = await sweepOrphanBlobs(t.deps, { dryRun: false })
    expect(report.scanned).toBe(0)
    expect(await import('node:fs/promises').then((fs) => fs.readFile(outside, 'utf8'))).toBe('not ours')

    const { list: _list, ...noList } = t.deps.storage
    t.deps.storage = noList
    expect(await sweepOrphanBlobs(t.deps)).toMatchObject({ supported: false, scanned: 0, deleted: 0 })
  })

  it('POST /api/admin/orphan-sweep: instance admins only; defaults to ORPHAN_SWEEP_DRY_RUN; last run shows on admin health', async () => {
    const { orphans } = await setup()
    const admin = await seedUser(t.deps, { isInstanceAdmin: true })
    const member = await seedUser(t.deps)
    const post = (u: typeof admin, body: unknown) =>
      t.request('/api/admin/orphan-sweep', { method: 'POST', headers: u.headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) })

    expect((await post(member, {})).status).toBe(403)
    expect((await post(admin, { dryRun: 'yes' })).status).toBe(422)
    const dry = await json<OrphanSweepReport>(await post(admin, {}), 200)
    expect(dry).toMatchObject({ dryRun: true, orphanCount: 4, deleted: 0 })
    expect(await exists(orphans.lostUpload)).toBe(true)

    const real = await json<OrphanSweepReport>(await post(admin, { dryRun: false }), 200)
    expect(real).toMatchObject({ dryRun: false, deleted: 4 })
    const health = await json<AdminHealth>(await t.request('/api/admin/health', { headers: admin.headers() }), 200)
    expect(health.orphanSweep.lastRun).toMatchObject({ dryRun: false, deleted: 4 })
  })

  it('maps storage keys to their envelope', () => {
    expect(envelopeIdOfKey('documents/env_a/doc_1.pdf')).toBe('env_a')
    expect(envelopeIdOfKey('completed/env_a.pdf')).toBe('env_a')
    expect(envelopeIdOfKey('completed/env_a/attempt.pdf')).toBe('env_a')
    expect(envelopeIdOfKey('certificates/env_a.pdf.1.2.tmp')).toBe('env_a')
    expect(envelopeIdOfKey('templates/tpl_a/doc.pdf')).toBeNull()
    expect(envelopeIdOfKey('branding/ws_a/logo.png')).toBeNull()
  })
})

describe('config', () => {
  it('parses the ops variables with safe defaults', () => {
    const c = loadConfig({ NODE_ENV: 'test' })
    expect(c).toMatchObject({ stuckEnvelopeMinutes: 30, orphanSweepIntervalHours: 24, orphanSweepGraceHours: 24, orphanSweepDryRun: true })
    const d = loadConfig({ NODE_ENV: 'test', STUCK_ENVELOPE_MINUTES: '15', ORPHAN_SWEEP_INTERVAL_HOURS: '0', ORPHAN_SWEEP_GRACE_HOURS: '72', ORPHAN_SWEEP_DRY_RUN: '0' })
    expect(d).toMatchObject({ stuckEnvelopeMinutes: 15, orphanSweepIntervalHours: 0, orphanSweepGraceHours: 72, orphanSweepDryRun: false })
    expect(() => loadConfig({ NODE_ENV: 'test', ORPHAN_SWEEP_GRACE_HOURS: '0' })).toThrow(ConfigError)
    expect(() => loadConfig({ NODE_ENV: 'test', STUCK_ENVELOPE_MINUTES: '1' })).toThrow(ConfigError)
  })
})
