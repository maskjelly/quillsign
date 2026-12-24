import { sha256Hex, type ApiError, type AuditTrail, type CreateApiKeyResponse } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrgEvent } from '../../platform/org-audit'
import { storageKeys } from '../../platform/storage/index'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, seedFinishedEnvelope, type SeededEnvelope, type TestApp } from '../../testing/index'
import { runInTx } from '../audit/service'
import { dispatchCompletionMail, enqueueCompletionMail } from '../completion/mail'
import { json, signer } from '../envelopes/test-support'
import { recipients } from '../envelopes/schema'
import { issueSigningToken } from '../signing/tokens'
import { files } from './schema'
import { FileIntegrityError, readFileById } from './service'

// Task #195 (security #84): stored originals, completed PDFs and certificates are verified against their recorded
// SHA-256 before they leave the server. A tampered blob is never served: 500 integrity_failed, one audit event per
// tampered digest, an org audit event and an error log.

let t: TestApp
let dana: SignedInUser
let seeded: SeededEnvelope
let logError: ReturnType<typeof vi.spyOn>
let orgEvents: OrgEvent[]

const TAMPERED = new TextEncoder().encode('%PDF-1.7 tampered bytes')

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
  seeded = await seedFinishedEnvelope(t.deps, { workspaceId: dana.workspaceId, userId: dana.user.id, title: 'Lease' })
  logError = vi.spyOn(t.deps.log, 'error')
  orgEvents = []
  t.deps.hooks.orgAudit = { record: async (e) => void orgEvents.push(e) }
})
afterEach(async () => {
  vi.restoreAllMocks()
  await t.close()
})

const tamper = (key: string) => t.deps.storage.put(key, TAMPERED, 'application/pdf')

async function integrityEvents() {
  const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${seeded.envelopeId}/audit`), 200)
  return { trail, events: trail.events.filter((e) => e.type === 'document.integrity_failed') }
}

async function expectRefused(res: Response) {
  const body = await res.text()
  expect(res.status, body).toBe(500)
  expect(res.headers.get('content-type')).toMatch(/application\/json/)
  expect(body).not.toContain('tampered')
  expect((JSON.parse(body) as ApiError).error.code).toBe('integrity_failed')
}

async function signerToken(): Promise<string> {
  const [r] = await t.deps.db.select().from(recipients).where(eq(recipients.envelopeId, seeded.envelopeId))
  return issueSigningToken(t.deps, t.deps.db, { envelopeId: seeded.envelopeId, recipientId: r!.id, expiresAt: new Date(t.clock().getTime() + 86_400_000) })
}

describe('#195 sender downloads', () => {
  it('serves intact files and refuses a tampered completed PDF with 500 integrity_failed, audit, org event and log', async () => {
    const ok = await dana.request(`/api/envelopes/${seeded.envelopeId}/completed`)
    expect(ok.status).toBe(200)
    expect(logError).not.toHaveBeenCalled()

    await tamper(storageKeys.completed(seeded.envelopeId))
    await expectRefused(await dana.request(`/api/envelopes/${seeded.envelopeId}/completed`))

    const { events, trail } = await integrityEvents()
    expect(trail.chain.valid).toBe(true)
    expect(events).toHaveLength(1)
    expect(events[0]!.data).toMatchObject({ file: 'completed', channel: 'sender_download', expectedSha256: seeded.completedSha256 })
    expect(events[0]!.actor.label).toContain('dana@example.com')
    expect(orgEvents).toEqual([expect.objectContaining({ type: 'file.integrity_failed', outcome: 'failure', workspaceId: dana.workspaceId })])
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('FILE INTEGRITY FAILURE'), expect.objectContaining({ alert: 'file_integrity' }))
    // the failed attempt is not recorded as a download
    expect(trail.events.filter((e) => e.type === 'document.downloaded')).toHaveLength(1)

    // retries keep failing and keep alerting, but do not flood the legal audit trail
    await expectRefused(await dana.request(`/api/envelopes/${seeded.envelopeId}/completed`))
    expect((await integrityEvents()).events).toHaveLength(1)
    expect(orgEvents).toHaveLength(2)
  })

  it('refuses a tampered certificate', async () => {
    await tamper(storageKeys.certificate(seeded.envelopeId))
    await expectRefused(await dana.request(`/api/envelopes/${seeded.envelopeId}/certificate`))
    expect((await integrityEvents()).events[0]!.data).toMatchObject({ file: 'certificate' })
  })

  it('refuses a tampered original on both download and preview', async () => {
    await tamper(storageKeys.document(seeded.envelopeId, seeded.documentId))
    await expectRefused(await dana.request(`/api/envelopes/${seeded.envelopeId}/documents/${seeded.documentId}/file`))
    await expectRefused(await dana.request(`/api/envelopes/${seeded.envelopeId}/documents/${seeded.documentId}/preview`))
    const { events } = await integrityEvents()
    expect(events).toHaveLength(1) // same file, same tampered digest
    expect(events[0]!.data).toMatchObject({ file: 'original', documentId: seeded.documentId, expectedSha256: seeded.originalSha256 })
  })

  it('a files row rewritten to match the swapped bytes is still caught by the envelope digest', async () => {
    await tamper(storageKeys.completed(seeded.envelopeId))
    const forged = await sha256Hex(TAMPERED)
    await t.deps.db.update(files).set({ sha256: forged, sizeBytes: TAMPERED.byteLength }).where(eq(files.storageKey, storageKeys.completed(seeded.envelopeId)))
    await expectRefused(await dana.request(`/api/envelopes/${seeded.envelopeId}/completed`))
  })

  it('works for API-key callers too (same route, same check)', async () => {
    const created = await dana.request('/api/api-keys', { method: 'POST', json: { name: 'integration' } })
    expect(created.status).toBe(201)
    const { secret } = (await created.json()) as CreateApiKeyResponse
    await tamper(storageKeys.completed(seeded.envelopeId))
    await expectRefused(await t.app.request(`/api/envelopes/${seeded.envelopeId}/completed`, { headers: { authorization: `Bearer ${secret}` } }))
    expect((await integrityEvents()).events[0]!.actor.type).toBe('api_key')
  })
})

describe('#195 signer downloads', () => {
  it('refuses tampered completed PDF and certificate for a signer link', async () => {
    const token = await signerToken()
    expect((await signer(t, token, '/completed')).status).toBe(200)
    await tamper(storageKeys.completed(seeded.envelopeId))
    await tamper(storageKeys.certificate(seeded.envelopeId))
    await expectRefused(await signer(t, token, '/completed'))
    await expectRefused(await signer(t, token, '/certificate'))
    const { events } = await integrityEvents()
    expect(events.map((e) => e.data.file).sort()).toEqual(['certificate', 'completed'])
    expect(events.every((e) => e.actor.type === 'recipient' && e.data.channel === 'signer_download')).toBe(true)
  })
})

describe('#195 completion mail', () => {
  it('never attaches a tampered completed PDF: link only, integrity event recorded', async () => {
    const [r] = await t.deps.db.select().from(recipients).where(eq(recipients.envelopeId, seeded.envelopeId))
    await runInTx(t.deps.db, (tx) =>
      enqueueCompletionMail(t.deps, tx, { envelopeId: seeded.envelopeId, sender: { id: dana.user.id, name: 'Dana Okafor', email: 'dana@example.com' }, recipients: [r!] }),
    )
    await tamper(storageKeys.completed(seeded.envelopeId))
    await dispatchCompletionMail(t.deps, { envelopeId: seeded.envelopeId })
    const mails = await t.outbox({ kind: 'completed' })
    expect(mails.length).toBeGreaterThan(0)
    for (const m of mails) expect(m.attachments).toEqual([])
    const { events } = await integrityEvents()
    expect(events).toHaveLength(1)
    expect(events[0]!.data).toMatchObject({ file: 'completed', channel: 'email_attachment' })
    expect(events[0]!.actor.type).toBe('system')
  })
})

describe('#195 readFileById', () => {
  it('throws FileIntegrityError for any consumer when the bytes differ from the files row', async () => {
    const [row] = await t.deps.db.select().from(files).where(eq(files.storageKey, storageKeys.document(seeded.envelopeId, seeded.documentId)))
    await expect(readFileById(t.deps, t.deps.db, row!.id)).resolves.toMatchObject({ file: { id: row!.id } })
    await expect(readFileById(t.deps, t.deps.db, row!.id, { expectSha256: '0'.repeat(64) })).rejects.toBeInstanceOf(FileIntegrityError)
    await tamper(row!.storageKey)
    await expect(readFileById(t.deps, t.deps.db, row!.id)).rejects.toMatchObject({ code: 'integrity_failed', status: 500, fileId: row!.id })
  })
})
