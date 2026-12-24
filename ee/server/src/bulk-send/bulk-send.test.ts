import type { ApiError, AuditTrail, BulkSend, BulkSendList, BulkSendRowsPage, BulkSendValidation, DocumentInfo, Envelope, Template } from '@quillsign/core'
import { readFixture } from '@quillsign/core/fonts-node'
import { bulkImportAdmission, recipients, setOverride, setSubscription, users, verifyPassword } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { setMemberEnvelopeAccess } from '../teams/service'
import { processBulkSends } from './job'
import { bulkSendRows, type BulkSendRowData } from './schema'
import { prepareBulkSend } from './index'
import { isBulkSendHeld, migrateBulkSendAccessCodes } from './service'

// Bulk send end to end (task #60): CSV validation, batch creation, background processing into sent envelopes,
// progress/status, cancel, quota (upfront and mid-batch), plan gating, audit.

const JSON_HEADERS = { 'content-type': 'application/json' }
let t: TestApp
afterEach(() => t?.close())

async function setup(plan: 'team' | 'pro' = 'team') {
  t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
  const owner = await seedUser(t.deps, { name: 'Dana Okafor', email: 'dana@example.com' })
  await verify(owner)
  await setSubscription(t.deps, owner.workspaceId, { plan, provider: 'manual', seats: 2 })
  return owner
}

/** Cloud mode only lets verified accounts send. */
async function verify(u: SeededUser) {
  await t.deps.db.update(users).set({ emailVerifiedAt: t.deps.clock() }).where(eq(users.id, u.userId))
}

async function body<T>(res: Response, status: number): Promise<T> {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  return JSON.parse(text) as T
}

const api = (u: SeededUser, path: string, init: { method?: string; json?: unknown } = {}) =>
  t.request(path, {
    method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
    headers: u.headers(init.json !== undefined ? JSON_HEADERS : {}),
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  })

/** Template: Landlord (signer 1) + Tenant (signer 2) with a 'Unit number' text field for the tenant. */
async function leaseTemplate(u: SeededUser): Promise<Template> {
  const tpl = await body<Template>(await api(u, '/api/templates', { json: { title: 'Residential lease' } }), 201)
  const form = new FormData()
  form.set('file', new File([new Uint8Array(await readFixture('simple'))], 'lease.pdf', { type: 'application/pdf' }))
  const doc = await body<DocumentInfo>(await t.request(`/api/templates/${tpl.id}/documents`, { method: 'POST', body: form, headers: u.headers() }), 201)
  const withRoles = await body<Template>(
    await api(u, `/api/templates/${tpl.id}/roles`, {
      method: 'PUT',
      json: {
        roles: [
          { name: 'Landlord', role: 'signer', routingOrder: 1 },
          { name: 'Tenant', role: 'signer', routingOrder: 1 },
        ],
      },
    }),
    200,
  )
  const [landlord, tenant] = withRoles.roles
  return body<Template>(
    await api(u, `/api/templates/${tpl.id}/fields`, {
      method: 'PUT',
      json: {
        fields: [
          { roleId: landlord!.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 600, w: 180, h: 48 },
          { roleId: tenant!.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 680, w: 180, h: 48 },
          { roleId: tenant!.id, documentId: doc.id, kind: 'text', page: 0, x: 280, y: 680, w: 200, h: 20, required: false, label: 'Unit number' },
        ],
      },
    }),
    200,
  )
}

const HEADER = 'Landlord name,Landlord email,Tenant name,Tenant email,Field: Unit number'
function csvFor(n: number, start = 1): string {
  const rows = Array.from({ length: n }, (_, i) => `Lena Park,lena@example.com,Tenant ${start + i},tenant${start + i}@example.com,Unit ${start + i}`)
  return [HEADER, ...rows].join('\n') + '\n'
}

function createBatch(u: SeededUser, templateId: string, csv: string, extra: Record<string, unknown> = {}) {
  return api(u, '/api/ee/bulk-sends', { json: { templateId, csv, filename: 'tenants.csv', ...extra } })
}

const getBatch = async (u: SeededUser, id: string) => body<BulkSend>(await api(u, `/api/ee/bulk-sends/${id}`), 200)
const getRows = async (u: SeededUser, id: string, q = '') => body<BulkSendRowsPage>(await api(u, `/api/ee/bulk-sends/${id}/rows${q}`), 200)

describe('bulk send: plan gating', () => {
  it('is locked below Team (402 feature_locked) but lists history', async () => {
    const u = await setup('pro')
    const tpl = await leaseTemplate(u)
    const res = await api(u, '/api/ee/bulk-sends/validate', { json: { templateId: tpl.id, csv: csvFor(1) } })
    expect(await body(res, 402)).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'bulk_send', plan: 'pro', requiredPlan: 'team' } } })
    expect((await createBatch(u, tpl.id, csvFor(1))).status).toBe(402)
    expect(await body<BulkSendList>(await api(u, '/api/ee/bulk-sends'), 200)).toEqual({ items: [], nextCursor: null })
  })
})

describe('bulk send: validation', () => {
  it('validates a multipart CSV upload and reports row-level errors without storing anything', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const csv = [HEADER, 'Lena Park,lena@example.com,Tomas,tomas@example.com,12B', 'Lena Park,lena@example.com,,not-an-email,', '"broken,row'].join('\r\n')
    const form = new FormData()
    form.set('templateId', tpl.id)
    form.set('file', new File([csv], 'tenants.csv', { type: 'text/csv' }))
    const v = await body<BulkSendValidation>(await t.request('/api/ee/bulk-sends/validate', { method: 'POST', body: form, headers: u.headers() }), 200)
    expect(v).toMatchObject({ templateId: tpl.id, rowCount: 3, validRowCount: 1, errorCount: 3, quota: { limit: 1000, used: 0, remaining: 1000 } })
    expect(v.errors).toEqual([
      { row: 2, column: 'Tenant name', message: 'Enter a name.' },
      { row: 2, column: 'Tenant email', message: 'Enter a valid email address.' },
      { row: 3, column: null, message: expect.stringMatching(/Line 4: A quoted value is never closed/) },
    ])
    expect(v.preview).toEqual([{ row: 1, title: 'Residential lease', recipients: [expect.objectContaining({ roleName: 'Landlord' }), expect.objectContaining({ roleName: 'Tenant', email: 'tomas@example.com' })] }])

    // Creating with the same file is refused as a whole (422), with row/column paths.
    const create = await createBatch(u, tpl.id, csv)
    const err = await body<{ error: { code: string; details: { path: string; message: string }[] } }>(create, 422)
    expect(err.error.code).toBe('validation_failed')
    expect(err.error.details[0]).toEqual({ path: 'csv.2.Tenant name', message: 'Row 2, Tenant name: Enter a name.' })
    expect((await body<BulkSendList>(await api(u, '/api/ee/bulk-sends'), 200)).items).toEqual([])
  })

  it('rejects non-UTF-8 files, foreign templates and viewers', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const form = new FormData()
    form.set('templateId', tpl.id)
    form.set('file', new File([new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0xff, 0xfe, 0x0a])], 'latin1.csv'))
    const bad = await body<{ error: { code: string } }>(await t.request('/api/ee/bulk-sends/validate', { method: 'POST', body: form, headers: u.headers() }), 422)
    expect(bad.error.code).toBe('validation_failed')

    const other = await seedUser(t.deps)
    await setSubscription(t.deps, other.workspaceId, { plan: 'team', provider: 'manual', seats: 2 })
    expect((await api(other, '/api/ee/bulk-sends/validate', { json: { templateId: tpl.id, csv: csvFor(1) } })).status).toBe(404)

    const viewer = await seedUser(t.deps, { workspaceId: u.workspaceId, role: 'viewer' })
    expect((await createBatch(viewer, tpl.id, csvFor(1))).status).toBe(403)
  })
})

describe('bulk send: processing', () => {
  it('sends one envelope per row in the background, with progress, prefills and audit', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const created = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(3), { subject: 'Your lease' }), 201)
    expect(created).toMatchObject({
      title: 'Residential lease (3 recipients)',
      status: 'queued',
      templateTitle: 'Residential lease',
      progress: { total: 3, pending: 3, sent: 0, failed: 0, cancelled: 0 },
      createdBy: { id: u.userId, name: 'Dana Okafor' },
      csv: { filename: 'tenants.csv', rows: 3 },
    })
    expect(created.events.map((e) => e.type)).toEqual(['bulk_send.created'])
    expect(created.events[0]!.actor).toEqual({ type: 'user', id: u.userId, label: 'Dana Okafor <dana@example.com>' })

    // Rows already reserved count against the quota preview.
    const v = await body<BulkSendValidation>(await api(u, '/api/ee/bulk-sends/validate', { json: { templateId: tpl.id, csv: csvFor(1) } }), 200)
    expect(v.quota).toEqual({ limit: 1000, used: 3, remaining: 997 })

    expect(await processBulkSends(t.deps)).toEqual({ batches: 1, sent: 3, failed: 0 })
    const done = await getBatch(u, created.id)
    expect(done.status).toBe('completed')
    expect(done.progress).toEqual({ total: 3, pending: 0, sent: 3, failed: 0, cancelled: 0 })
    expect(done.events.map((e) => e.type)).toEqual(['bulk_send.created', 'bulk_send.started', 'bulk_send.completed'])
    expect(done.finishedAt).not.toBeNull()

    const { rows } = await getRows(u, created.id)
    expect(rows.map((r) => [r.row, r.status, r.recipients[1]!.email])).toEqual([
      [1, 'sent', 'tenant1@example.com'],
      [2, 'sent', 'tenant2@example.com'],
      [3, 'sent', 'tenant3@example.com'],
    ])

    // Each row is a real sent envelope: subject override, prefilled text field, audit trail naming the batch.
    const env = await body<Envelope>(await api(u, `/api/envelopes/${rows[1]!.envelopeId}`), 200)
    expect(env).toMatchObject({ status: 'sent', subject: 'Your lease', title: 'Residential lease' })
    expect(env.fields.find((f) => f.kind === 'text')!.value).toBe('Unit 2')
    const trail = await body<AuditTrail>(await api(u, `/api/envelopes/${env.id}/audit`), 200)
    const createdEvent = trail.events.find((e) => e.type === 'envelope.created')!
    expect(createdEvent.data).toMatchObject({ bulkSendId: created.id, bulkSendRow: 2, templateId: tpl.id })
    expect(trail.events.map((e) => e.type)).toContain('envelope.sent')

    // Both signers of each envelope were invited (6 sign requests) and the month usage counts 3 envelopes.
    expect(await t.outbox({ kind: 'sign_request' })).toHaveLength(6)
    const ent = await body<{ usage: { envelopes_per_month: number } }>(await api(u, '/api/entitlements'), 200)
    expect(ent.usage.envelopes_per_month).toBe(3)

    // Nothing left to do; filters and paging on rows.
    expect(await processBulkSends(t.deps)).toEqual({ batches: 0, sent: 0, failed: 0 })
    const page = await getRows(u, created.id, '?status=sent&limit=2')
    expect(page.rows.map((r) => r.row)).toEqual([1, 2])
    expect((await getRows(u, created.id, `?status=sent&cursor=${page.nextCursor}`)).rows.map((r) => r.row)).toEqual([3])
    const list = await body<BulkSendList>(await api(u, '/api/ee/bulk-sends'), 200)
    expect(list.items.map((b) => b.id)).toEqual([created.id])
  })

  it('cancels a running batch: rows not yet sent are cancelled, sent envelopes stay', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(4)), 201)
    expect(await processBulkSends(t.deps, { maxRows: 1 })).toMatchObject({ sent: 1 })
    expect((await getBatch(u, id)).status).toBe('processing')

    // A plain member who did not start it cannot cancel; strangers get 404.
    const member = await seedUser(t.deps, { workspaceId: u.workspaceId, role: 'member' })
    expect((await api(member, `/api/ee/bulk-sends/${id}/cancel`, { json: {} })).status).toBe(403)
    const stranger = await seedUser(t.deps)
    expect((await api(stranger, `/api/ee/bulk-sends/${id}`)).status).toBe(404)
    expect((await api(stranger, `/api/ee/bulk-sends/${id}/cancel`, { json: {} })).status).toBe(404)

    const cancelled = await body<BulkSend>(await api(u, `/api/ee/bulk-sends/${id}/cancel`, { json: {} }), 200)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.progress).toEqual({ total: 4, pending: 0, sent: 1, failed: 0, cancelled: 3 })
    expect(cancelled.events.at(-1)).toMatchObject({ type: 'bulk_send.cancelled', data: { cancelledRows: 3 } })

    expect(await processBulkSends(t.deps)).toEqual({ batches: 0, sent: 0, failed: 0 })
    expect(await t.outbox({ kind: 'sign_request' })).toHaveLength(2)
    const sent = (await getRows(u, id, '?status=sent')).rows
    expect((await body<Envelope>(await api(u, `/api/envelopes/${sent[0]!.envelopeId}`), 200)).status).toBe('sent')
    expect((await api(u, `/api/ee/bulk-sends/${id}/cancel`, { json: {} })).status).toBe(409)
  })

  it('refuses a batch larger than the remaining monthly quota (402) up front', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    await setOverride(t.deps, u.workspaceId, 'envelopes_per_month', 2)
    const res = await createBatch(u, tpl.id, csvFor(3))
    expect(await body(res, 402)).toMatchObject({
      error: { code: 'quota_exceeded', details: { key: 'envelopes_per_month', limit: 2, used: 0, requested: 3 } },
    })
    const v = await body<BulkSendValidation>(await api(u, '/api/ee/bulk-sends/validate', { json: { templateId: tpl.id, csv: csvFor(3) } }), 200)
    expect(v.errors[0]).toMatchObject({ row: null, message: expect.stringMatching(/only 2 are left/) })
    expect((await createBatch(u, tpl.id, csvFor(2))).status).toBe(201)
  })

  it('pauses when the quota runs out mid-batch and resumes after an upgrade', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(3)), 201)
    // The plan shrinks (or other senders used it up) after the batch was accepted.
    await setOverride(t.deps, u.workspaceId, 'envelopes_per_month', 1)
    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 1 })
    const paused = await getBatch(u, id)
    expect(paused).toMatchObject({ status: 'paused', pausedReason: 'quota_exceeded', progress: { sent: 1, pending: 2 } })
    expect(paused.events.at(-1)).toMatchObject({ type: 'bulk_send.paused', actor: { type: 'system' }, data: { reason: 'quota_exceeded' } })
    // Paused batches are not picked up, and resuming while still over quota is refused.
    expect(await processBulkSends(t.deps)).toEqual({ batches: 0, sent: 0, failed: 0 })
    expect(await body(await api(u, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 402)).toMatchObject({ error: { code: 'quota_exceeded' } })

    await setOverride(t.deps, u.workspaceId, 'envelopes_per_month', 10)
    const resumed = await body<BulkSend>(await api(u, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 200)
    expect(resumed.status).toBe('processing')
    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 2 })
    const done = await getBatch(u, id)
    expect(done.status).toBe('completed')
    expect(done.progress).toMatchObject({ sent: 3, pending: 0 })
    expect(done.events.map((e) => e.type)).toEqual([
      'bulk_send.created',
      'bulk_send.started',
      'bulk_send.paused',
      'bulk_send.resumed',
      'bulk_send.completed',
    ])
  })

  it('pauses on a downgrade, and fails the batch when the template is deleted', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(2)), 201)
    await setSubscription(t.deps, u.workspaceId, { plan: 'pro', provider: 'manual' })
    await processBulkSends(t.deps)
    expect(await getBatch(u, id)).toMatchObject({ status: 'paused', pausedReason: 'feature_locked' })
    // Reads and cancel keep working without the entitlement; resume needs it.
    expect((await api(u, `/api/ee/bulk-sends/${id}/resume`, { json: {} })).status).toBe(402)

    await setSubscription(t.deps, u.workspaceId, { plan: 'team', provider: 'manual', seats: 2 })
    await body(await api(u, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 200)
    expect((await api(u, `/api/templates/${tpl.id}`, { method: 'DELETE' })).status).toBe(204)
    await processBulkSends(t.deps)
    const failed = await getBatch(u, id)
    expect(failed).toMatchObject({ status: 'failed', failureReason: expect.stringMatching(/template was deleted/), progress: { cancelled: 2, sent: 0 } })
    expect((await getRows(u, id)).rows[0]!.error).toMatchObject({ code: 'not_found' })
  })

  it('records a row failure and keeps going', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(2)), 201)
    // Rows are validated up front, so corrupt row 1 behind the validator's back (as if the template's roles changed).
    const [row] = await t.deps.db.select().from(bulkSendRows).where(eq(bulkSendRows.rowNumber, 1))
    await t.deps.db
      .update(bulkSendRows)
      .set({ data: { ...row!.data, recipients: row!.data.recipients.map((r) => ({ ...r, roleId: 'trl_gone' })) } })
      .where(eq(bulkSendRows.id, row!.id))
    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 1, failed: 1 })
    const done = await getBatch(u, id)
    expect(done).toMatchObject({ status: 'completed', progress: { sent: 1, failed: 1 } })
    const failedRow = (await getRows(u, id, '?status=failed')).rows[0]!
    expect(failedRow).toMatchObject({ row: 1, envelopeId: null, error: { code: 'validation_failed' } })
    // The half-built draft was cleaned up by the templates module.
    const envs = await body<{ items: unknown[] }>(await api(u, '/api/envelopes?view=drafts'), 200)
    expect(envs.items).toEqual([])
  })
})

describe('bulk send: sender who may not send (cloud, task #170)', () => {
  const unverify = (u: SeededUser) => t.deps.db.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, u.userId))
  const VERIFY = /^Verify your email address before sending/

  it('refuses an unverified sender up front: a file-level error on validate, 422 send_blocked on create', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    await unverify(u)

    const v = await body<BulkSendValidation>(await api(u, '/api/ee/bulk-sends/validate', { json: { templateId: tpl.id, csv: csvFor(2) } }), 200)
    expect(v).toMatchObject({ validRowCount: 2, errorCount: 1 })
    expect(v.errors[0]).toEqual({ row: null, column: null, message: expect.stringMatching(VERIFY) })

    // Same reason code as a single envelope send (envelopes service: send_blocked / email_not_verified).
    const err = await body<{ error: { code: string; message: string; details: unknown } }>(await createBatch(u, tpl.id, csvFor(2)), 422)
    expect(err.error).toEqual({ code: 'send_blocked', message: expect.stringMatching(VERIFY), details: [{ code: 'email_not_verified' }] })
    expect((await body<BulkSendList>(await api(u, '/api/ee/bulk-sends'), 200)).items).toEqual([])

    await verify(u)
    expect((await body<BulkSendValidation>(await api(u, '/api/ee/bulk-sends/validate', { json: { templateId: tpl.id, csv: csvFor(2) } }), 200)).errorCount).toBe(0)
    expect((await createBatch(u, tpl.id, csvFor(2))).status).toBe(201)
  })

  it('pauses (not fails) when the sender loses verification mid-batch, and resumes once they verify (task #174)', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(3)), 201)
    expect(await processBulkSends(t.deps, { maxRows: 1 })).toMatchObject({ sent: 1, failed: 0 })
    await unverify(u)

    // No row is claimed or failed: the batch pauses with its own reason and every unsent row stays pending.
    expect(await processBulkSends(t.deps)).toMatchObject({ batches: 1, sent: 0, failed: 0 })
    const paused = await getBatch(u, id)
    expect(paused).toMatchObject({ status: 'paused', pausedReason: 'send_blocked', failureReason: null, progress: { sent: 1, pending: 2, failed: 0, cancelled: 0 } })
    expect(paused.events.at(-1)).toMatchObject({
      type: 'bulk_send.paused',
      actor: { type: 'system' },
      data: { reason: 'send_blocked', message: expect.stringMatching(/must verify their email address/) },
    })
    expect((await getRows(u, id, '?status=failed')).rows).toEqual([])
    // Paused batches are not picked up; resume is refused until the creator verifies.
    expect(await processBulkSends(t.deps)).toEqual({ batches: 0, sent: 0, failed: 0 })
    expect(await body(await api(u, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 422)).toMatchObject({ error: { code: 'send_blocked' } })

    await verify(u)
    expect((await body<BulkSend>(await api(u, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 200)).pausedReason).toBeNull()
    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 2, failed: 0 })
    const done = await getBatch(u, id)
    expect(done).toMatchObject({ status: 'completed', progress: { sent: 3, pending: 0, failed: 0 } })
    expect(done.events.map((e) => e.type)).toEqual(['bulk_send.created', 'bulk_send.started', 'bulk_send.paused', 'bulk_send.resumed', 'bulk_send.completed'])
  })

  it('pauses a queued batch before it starts when its creator is unverified', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(2)), 201)
    await unverify(u)
    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 0, failed: 0 })
    expect(await getBatch(u, id)).toMatchObject({ status: 'paused', pausedReason: 'send_blocked', progress: { pending: 2, sent: 0 } })
  })

  it('refuses to resume a paused batch while its creator is unverified, naming whose email it is', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(2)), 201)
    await setOverride(t.deps, u.workspaceId, 'envelopes_per_month', 1)
    await processBulkSends(t.deps)
    expect((await getBatch(u, id)).status).toBe('paused')
    await setOverride(t.deps, u.workspaceId, 'envelopes_per_month', 10)
    await unverify(u)

    const own = await body<{ error: { code: string; message: string; details: unknown } }>(await api(u, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 422)
    expect(own.error).toEqual({ code: 'send_blocked', message: expect.stringMatching(VERIFY), details: [{ code: 'email_not_verified' }] })

    // A (verified) admin resuming someone else's batch: envelopes still go out as the creator.
    const admin = await seedUser(t.deps, { workspaceId: u.workspaceId, role: 'admin' })
    await verify(admin)
    const byAdmin = await body<{ error: { code: string; message: string; details: unknown } }>(await api(admin, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 422)
    expect(byAdmin.error).toMatchObject({ code: 'send_blocked', message: expect.stringMatching(/person who started this bulk send must verify/), details: [{ code: 'email_not_verified' }] })
    expect((await getBatch(u, id)).status).toBe('paused')

    await verify(u)
    expect((await body<BulkSend>(await api(admin, `/api/ee/bulk-sends/${id}/resume`, { json: {} }), 200)).status).toBe('processing')
    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 1 })
    expect((await getBatch(u, id)).status).toBe('completed')
  })
})

describe('bulk send: envelope sharing policy (task #211)', () => {
  it("hides colleagues' batches, rows and recipients from a member limited to their own envelopes", async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(2)), 201)
    const member = await seedUser(t.deps, { workspaceId: u.workspaceId, role: 'member' })
    await verify(member)

    // Default (view_all): the member sees the owner's batch.
    expect((await body<BulkSendList>(await api(member, '/api/ee/bulk-sends'), 200)).items.map((b) => b.id)).toEqual([id])
    expect((await api(member, `/api/ee/bulk-sends/${id}/rows`)).status).toBe(200)

    await setMemberEnvelopeAccess(t.deps.db, u.workspaceId, 'own', t.deps.clock())
    expect(await body<BulkSendList>(await api(member, '/api/ee/bulk-sends'), 200)).toEqual({ items: [], nextCursor: null })
    for (const path of [`/api/ee/bulk-sends/${id}`, `/api/ee/bulk-sends/${id}/rows`]) {
      const res = await api(member, path)
      expect(res.status).toBe(404)
      expect(await res.text()).not.toContain('tenant1@example.com')
    }
    expect((await api(member, `/api/ee/bulk-sends/${id}/cancel`, { json: {} })).status).toBe(404)

    // Their own batch stays visible; the owner still sees everything.
    const mine = await body<BulkSend>(await createBatch(member, (await leaseTemplate(member)).id, csvFor(1)), 201)
    expect((await body<BulkSendList>(await api(member, '/api/ee/bulk-sends'), 200)).items.map((b) => b.id)).toEqual([mine.id])
    expect((await getRows(member, mine.id)).rows).toHaveLength(1)
    expect((await body<BulkSendList>(await api(u, '/api/ee/bulk-sends'), 200)).items.map((b) => b.id).sort()).toEqual([id, mine.id].sort())
    expect((await getRows(u, id)).rows).toHaveLength(2)
  })
})

describe('bulk send: signer access codes are never stored in plaintext (task #218)', () => {
  const CODE_HEADER = 'Landlord name,Landlord email,Tenant name,Tenant email,Tenant access code'

  it('stores only a verifier at import, and the sent envelope checks the original code', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const csv = `${CODE_HEADER}\nLena Park,lena@example.com,Tomas,tomas@example.com,SECRET-4821\n`
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csv), 201)
    const [row] = await t.deps.db.select().from(bulkSendRows).where(eq(bulkSendRows.bulkSendId, id))
    expect(JSON.stringify(row!.data)).not.toContain('SECRET-4821')
    const tenant = row!.data.recipients.find((r) => r.email === 'tomas@example.com')!
    expect(tenant.accessCode).toBeUndefined()
    expect(tenant.accessCodeHash).toMatch(/^scrypt\$/)
    expect(await verifyPassword('SECRET-4821', tenant.accessCodeHash!)).toBe(true)
    expect(row!.data.recipients.find((r) => r.email === 'lena@example.com')!.accessCodeHash).toBeNull()

    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 1, failed: 0 })
    const [sent] = await t.deps.db.select().from(bulkSendRows).where(eq(bulkSendRows.bulkSendId, id))
    const envRecipients = await t.deps.db.select().from(recipients).where(eq(recipients.envelopeId, sent!.envelopeId!))
    const envTenant = envRecipients.find((r) => r.email === 'tomas@example.com')!
    expect(await verifyPassword('SECRET-4821', envTenant.accessCodeHash!)).toBe(true)
    expect(envRecipients.find((r) => r.email === 'lena@example.com')!.accessCodeHash).toBeNull()
  })

  it('migrates legacy rows: pending codes are hashed (and still work), finished rows lose them; idempotent', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(2)), 201)
    const rows = await t.deps.db.select().from(bulkSendRows).where(eq(bulkSendRows.bulkSendId, id))
    // Simulate pre-#218 storage: plaintext codes in data; row 2 already finished.
    const legacy = (d: BulkSendRowData, code: string): BulkSendRowData => ({
      ...d,
      recipients: d.recipients.map(({ accessCodeHash: _h, ...r }) => ({ ...r, accessCode: r.roleName === 'Tenant' ? code : null })),
    })
    await t.deps.db.update(bulkSendRows).set({ data: legacy(rows[0]!.data, 'OLD-1111') }).where(eq(bulkSendRows.id, rows[0]!.id))
    await t.deps.db.update(bulkSendRows).set({ data: legacy(rows[1]!.data, 'OLD-2222'), status: 'failed' }).where(eq(bulkSendRows.id, rows[1]!.id))

    expect(await migrateBulkSendAccessCodes(t.deps)).toBe(2)
    expect(await migrateBulkSendAccessCodes(t.deps)).toBe(0)
    const after = new Map((await t.deps.db.select().from(bulkSendRows).where(eq(bulkSendRows.bulkSendId, id))).map((r) => [r.id, r]))
    const pending = after.get(rows[0]!.id)!
    const done = after.get(rows[1]!.id)!
    expect(JSON.stringify(pending.data) + JSON.stringify(done.data)).not.toMatch(/OLD-|"accessCode":/)
    expect(await verifyPassword('OLD-1111', pending.data.recipients.find((r) => r.roleName === 'Tenant')!.accessCodeHash!)).toBe(true)
    expect(done.data.recipients.every((r) => r.accessCodeHash === null)).toBe(true)

    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 1 })
    const sent = (await t.deps.db.select().from(bulkSendRows).where(eq(bulkSendRows.id, rows[0]!.id)))[0]!
    const tenantRow = (await t.deps.db.select().from(recipients).where(eq(recipients.envelopeId, sent.envelopeId!))).find((r) => r.email.startsWith('tenant'))!
    expect(await verifyPassword('OLD-1111', tenantRow.accessCodeHash!)).toBe(true)
  })
})

describe('bulk send: access code migration fails closed (task #231)', () => {
  it('retries once, then holds bulk send (routes 503, job sends nothing) until a later run succeeds', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const { id } = await body<BulkSend>(await createBatch(u, tpl.id, csvFor(1)), 201)

    let calls = 0
    const broken = async () => {
      calls += 1
      throw new Error('database is locked')
    }
    expect(await prepareBulkSend(t.deps, broken)).toBe(false)
    expect(calls).toBe(2)
    expect(isBulkSendHeld(t.deps)).toBe(true)
    const list = await body<ApiError>(await api(u, '/api/ee/bulk-sends'), 503)
    expect(list.error.code).toBe('service_unavailable')
    expect((await api(u, `/api/ee/bulk-sends/${id}`)).status).toBe(503)
    expect((await createBatch(u, tpl.id, csvFor(1))).status).toBe(503)
    expect(await processBulkSends(t.deps)).toEqual({ batches: 0, sent: 0, failed: 0 })
    // Other features keep working.
    expect((await api(u, `/api/templates/${tpl.id}`)).status).toBe(200)

    // A run that succeeds (on retry) lifts the hold.
    let flaky = 0
    expect(await prepareBulkSend(t.deps, async (d) => (++flaky === 1 ? Promise.reject(new Error('busy')) : migrateBulkSendAccessCodes(d)))).toBe(true)
    expect(flaky).toBe(2)
    expect(isBulkSendHeld(t.deps)).toBe(false)
    expect((await getBatch(u, id)).id).toBe(id)
    expect(await processBulkSends(t.deps)).toMatchObject({ sent: 1 })
  })
})

describe('bulk send: import admission (task #246)', () => {
  it('refuses with 429 + Retry-After when the workspace or the process has too many imports in progress', async () => {
    const u = await setup()
    const tpl = await leaseTemplate(u)
    const held: (() => void)[] = []
    try {
      // Per workspace: two imports already in progress for this workspace.
      for (let i = 0; i < 2; i++) held.push(bulkImportAdmission.tryAcquire(u.workspaceId)!)
      const busy = await createBatch(u, tpl.id, csvFor(1))
      expect(busy.headers.get('retry-after')).toMatch(/^\d+$/)
      expect(await body<ApiError>(busy, 429)).toMatchObject({ error: { code: 'rate_limited' } })
      held.splice(0).forEach((r) => r())

      // Globally: other workspaces fill the process-wide bound.
      for (let i = 0; i < 8; i++) held.push(bulkImportAdmission.tryAcquire(`ws_other_${i % 4}`)!)
      expect(held.every(Boolean)).toBe(true)
      expect((await createBatch(u, tpl.id, csvFor(1))).status).toBe(429)
      held.pop()!()
      await body<BulkSend>(await createBatch(u, tpl.id, csvFor(1)), 201)
    } finally {
      held.forEach((r) => r())
    }
    // Every admission was released, including the ones the requests took.
    expect(bulkImportAdmission.total).toBe(0)
  })
})
