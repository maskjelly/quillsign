import type { AuditEvent, AuditTrail, CertificateInput, Envelope, SignerView } from '@quillsign/core'
import { sha256Hex } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { readFixture } from '@quillsign/core/fonts-node'
import { and, eq, like, or } from 'drizzle-orm'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from '../../platform/context'
import type { Mailer } from '../../platform/mail/index'
import type { Storage } from '../../platform/storage/index'
import { storageKeys } from '../../platform/storage/index'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { documents, envelopes } from '../envelopes/schema'
import { expireDueEnvelopes } from '../envelopes/service'
import { json, readyDraft, send, signer, TINY_PNG, tokenFor, verifyEmail } from '../envelopes/test-support'
import { files } from '../files/schema'
import { signatures } from '../signing/schema'
import { retryPendingCompletions } from './jobs'
import { ATTACH_MAX_BYTES, completionAttachmentAllowed, dispatchCompletionMail } from './mail'
import { completionDeliveries, envelopeCompletions } from './schema'
import { authenticationOf, COMPLETION_LEASE_MS, completeEnvelope } from './service'

// Regression tests for the completion review findings: #61 (one publisher, bytes match the recorded hash),
// #65 (on-time signatures survive expiry/void while completion is pending), #66 (durable completion mail),
// #67 (originals verified against frozen digests), #79 (no attachment for access-code recipients),
// #129 (no attachment for recipients a plugin verifies, e.g. SMS), #153 (certificate says how a signer authenticated).

// Pass-through spy on the (worker-thread) completion render, so tests can read the CertificateInput completion
// built (task #153). Spies inside the worker are not seen here, so wrap the main-thread entry point.
const certificateInputs = vi.hoisted(() => [] as CertificateInput[])
vi.mock('./render-pool', async (importOriginal) => {
  const real = await importOriginal<typeof import('./render-pool')>()
  return {
    ...real,
    renderCompletionBounded: (input: Parameters<typeof real.renderCompletionBounded>[0], onWarning?: (message: string) => void) => {
      certificateInputs.push(input.certificate)
      return real.renderCompletionBounded(input, onWarning)
    },
  }
})

let t: TestApp
let dana: SignedInUser
let realStorage: Storage
let realMailer: Mailer

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
  realStorage = t.deps.storage
  realMailer = t.deps.mailer
})
afterEach(async () => {
  await t.close()
})

function gate() {
  let open!: () => void
  const opened = new Promise<void>((r) => (open = r))
  return { opened, open }
}

/** Storage that runs `hook` before every put (it may throw or wait). */
function storageWith(hook: (key: string) => Promise<void> | void): Storage {
  return {
    put: async (key, bytes, type) => {
      await hook(key)
      return realStorage.put(key, bytes, type)
    },
    get: (key) => realStorage.get(key),
    delete: (key) => realStorage.delete(key),
  }
}

const failCompletedPuts = storageWith((key) => {
  if (key.startsWith('completed/')) throw new Error('disk full')
})

async function signAs(token: string, cookie?: string): Promise<void> {
  await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version }, cookie }), 200)
  const view = await json<SignerView>(await signer(t, token, '', { cookie }), 200)
  const values = view.fields.filter((f) => f.mine && f.kind === 'name').map((f) => ({ fieldId: f.id, value: f.prefill ?? 'Ana' }))
  await json(await signer(t, token, '/submit', { json: { values, signature: { method: 'draw', imagePng: TINY_PNG } }, cookie }), 200)
}

/** A one-signer envelope whose only signer has signed while in-process completion failed (status still sent). */
async function signedButNotCompleted(opts: { expiryDays?: number } = {}): Promise<string> {
  const { envelope } = await readyDraft(t, dana, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }], { extraFields: false })
  if (opts.expiryDays) await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`, { method: 'PATCH', json: { expiryDays: opts.expiryDays } }), 200)
  await send(dana, envelope.id)
  t.deps.storage = failCompletedPuts
  await signAs(await tokenFor(t, 'ana@example.com'))
  t.deps.storage = realStorage
  expect((await envelopeRow(envelope.id)).status).toBe('sent')
  return envelope.id
}

async function envelopeRow(id: string) {
  const [row] = await t.deps.db.select().from(envelopes).where(eq(envelopes.id, id))
  return row!
}

async function completedEvents(id: string) {
  const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${id}/audit`), 200)
  expect(trail.chain.valid).toBe(true)
  return trail.events.filter((e) => e.type === 'envelope.completed')
}

/** Downloads both outputs and checks the bytes against the hashes the envelope recorded. */
async function expectPublishedBytesMatchHashes(id: string) {
  const row = await envelopeRow(id)
  expect(row.status).toBe('completed')
  const pdf = new Uint8Array(await (await dana.request(`/api/envelopes/${id}/completed`)).arrayBuffer())
  const cert = new Uint8Array(await (await dana.request(`/api/envelopes/${id}/certificate`)).arrayBuffer())
  expect(await sha256Hex(pdf)).toBe(row.completedSha256)
  expect(await sha256Hex(cert)).toBe(row.certificateSha256)
}

/** Blobs actually on disk under completed/<id>/ and certificates/<id>/ (catches orphaned or overwritten attempts). */
async function completionBlobs(id: string) {
  const list = (dir: string) => readdir(path.join(t.dataDir, 'files', dir, id)).catch(() => [] as string[])
  return { completed: await list('completed'), certificates: await list('certificates') }
}

async function completionFiles(id: string) {
  return t.deps.db.select().from(files).where(or(like(files.storageKey, `completed/${id}/%`), like(files.storageKey, `certificates/${id}/%`)))
}

describe('#61 completion is claimed before rendering', () => {
  it('overlapping workers: only the lease holder renders; a worker whose lease expired cannot replace published bytes', async () => {
    const id = await signedButNotCompleted()

    // Worker A takes the lease, renders, then stalls right before writing its blob.
    const reached = gate()
    const release = gate()
    const depsA: Deps = {
      ...t.deps,
      storage: storageWith(async (key) => {
        if (key.startsWith('completed/')) {
          reached.open()
          await release.opened
        }
      }),
    }
    const a = completeEnvelope(depsA, id)
    await reached.opened

    // While A holds the lease every other worker backs off without rendering.
    expect(await Promise.all([completeEnvelope(t.deps, id), completeEnvelope(t.deps, id)])).toEqual(['in_progress', 'in_progress'])
    expect(await retryPendingCompletions(t.deps)).toBe(0)

    // A's lease runs out; worker B takes over and publishes.
    t.clock.advance(COMPLETION_LEASE_MS + 1000)
    expect(await completeEnvelope(t.deps, id)).toBe('completed')
    const published = await envelopeRow(id)

    // A wakes up, writes its own attempt blobs, fails to publish and removes them.
    release.open()
    expect(await a).toBe('already_completed')

    const after = await envelopeRow(id)
    expect(after.completedFileId).toBe(published.completedFileId)
    expect(after.completedSha256).toBe(published.completedSha256)
    await expectPublishedBytesMatchHashes(id)
    expect(await completedEvents(id)).toHaveLength(1)
    const rows = await completionFiles(id)
    expect(rows.map((f) => f.id).sort()).toEqual([published.completedFileId, published.certificateFileId].sort())
    const blobs = await completionBlobs(id)
    expect(blobs.completed.map((f) => `completed/${id}/${f}`)).toEqual(rows.filter((r) => r.storageKey.startsWith('completed/')).map((r) => r.storageKey))
    expect(blobs.certificates).toHaveLength(1)
    expect((await t.outbox({ kind: 'completed', to: 'ana@example.com' })).length).toBe(1)
  })

  it('concurrent callers on a fresh envelope complete it exactly once', async () => {
    const id = await signedButNotCompleted()
    const outcomes = await Promise.all([completeEnvelope(t.deps, id), completeEnvelope(t.deps, id), completeEnvelope(t.deps, id)])
    expect(outcomes.filter((o) => o === 'completed')).toHaveLength(1)
    expect(outcomes.every((o) => o === 'completed' || o === 'in_progress' || o === 'already_completed')).toBe(true)
    expect(await retryPendingCompletions(t.deps)).toBe(0)
    expect(await completedEvents(id)).toHaveLength(1)
    expect(await completionFiles(id)).toHaveLength(2)
    await expectPublishedBytesMatchHashes(id)
  })

  it('a failed blob write leaves nothing published, releases the lease, and the retry publishes matching bytes', async () => {
    const id = await signedButNotCompleted()
    t.deps.storage = storageWith((key) => {
      if (key.startsWith('certificates/')) throw new Error('write failed')
    })
    await expect(completeEnvelope(t.deps, id)).rejects.toThrow('write failed')
    t.deps.storage = realStorage

    const row = await envelopeRow(id)
    expect(row).toMatchObject({ status: 'sent', completedFileId: null, completedSha256: null })
    expect(await completionFiles(id)).toHaveLength(0)
    expect(await completionBlobs(id)).toEqual({ completed: [], certificates: [] })
    const [lease] = await t.deps.db.select().from(envelopeCompletions).where(eq(envelopeCompletions.envelopeId, id))
    expect(lease).toMatchObject({ leaseId: null, failure: null, lastError: 'write failed' })

    expect(await retryPendingCompletions(t.deps)).toBe(1)
    await expectPublishedBytesMatchHashes(id)
    expect(await completedEvents(id)).toHaveLength(1)
  })
})

describe('#65 envelopes signed before the deadline never expire while completion is pending', () => {
  it('expiry sweep, lazy expiry and void leave it sent; the retry completes it after the deadline', async () => {
    const id = await signedButNotCompleted({ expiryDays: 1 })
    t.clock.advance(25 * 60 * 60 * 1000) // past expires_at, completion still pending

    expect(await expireDueEnvelopes(t.deps)).toBe(0)
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${id}`), 200)).status).toBe('sent')
    const voided = await dana.request(`/api/envelopes/${id}/void`, { method: 'POST', json: { reason: 'Too late' } })
    expect(voided.status).toBe(409)
    expect((await envelopeRow(id)).status).toBe('sent')
    expect(await t.outbox({ kind: 'expired' })).toHaveLength(0)

    expect(await retryPendingCompletions(t.deps)).toBe(1)
    await expectPublishedBytesMatchHashes(id)
    expect(await expireDueEnvelopes(t.deps)).toBe(0)
    expect((await envelopeRow(id)).status).toBe('completed')
  })

  it('an envelope with a signer still to sign does expire', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }], { extraFields: false })
    await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`, { method: 'PATCH', json: { expiryDays: 1 } }), 200)
    await send(dana, envelope.id)
    t.clock.advance(25 * 60 * 60 * 1000)
    expect(await expireDueEnvelopes(t.deps)).toBe(1)
    expect((await envelopeRow(envelope.id)).status).toBe('expired')
  })
})

describe('#66 completion mail is durable', () => {
  async function completedWithCc(mailer: Mailer): Promise<string> {
    const { envelope } = await readyDraft(
      t,
      dana,
      [
        { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
        { name: 'Cy Watts', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
      ],
      { extraFields: false },
    )
    await send(dana, envelope.id)
    t.deps.mailer = mailer
    await signAs(await tokenFor(t, 'ana@example.com'))
    t.deps.mailer = realMailer
    expect((await envelopeRow(envelope.id)).status).toBe('completed')
    return envelope.id
  }

  const counts = async () =>
    Object.fromEntries(
      await Promise.all(['dana@example.com', 'ana@example.com', 'cy@example.com'].map(async (to) => [to, (await t.outbox({ kind: 'completed', to })).length])),
    )

  it('an adapter failure is retried with backoff; the cc recipient gets a working link; nobody gets a duplicate', async () => {
    const id = await completedWithCc({
      send: async (msg) => {
        if (msg.meta.kind === 'completed' && msg.to === 'cy@example.com') throw new Error('smtp 451')
        return realMailer.send(msg)
      },
    })
    expect(await counts()).toEqual({ 'dana@example.com': 1, 'ana@example.com': 1, 'cy@example.com': 0 })
    const [pending] = await t.deps.db
      .select()
      .from(completionDeliveries)
      .where(and(eq(completionDeliveries.envelopeId, id), eq(completionDeliveries.status, 'pending')))
    expect(pending).toMatchObject({ email: 'cy@example.com', attempts: 1 })

    expect(await dispatchCompletionMail(t.deps)).toBe(0) // backing off
    t.clock.advance(61_000)
    expect(await dispatchCompletionMail(t.deps)).toBe(1)
    expect(await dispatchCompletionMail(t.deps)).toBe(0)
    expect(await counts()).toEqual({ 'dana@example.com': 1, 'ana@example.com': 1, 'cy@example.com': 1 })

    const view = await json<SignerView>(await signer(t, await tokenFor(t, 'cy@example.com', 'completed')), 200)
    expect(view.state).toBe('envelope_completed')
  })

  it('a dispatch that dies mid-send (crash/restart) is picked up after its lease; the stale worker cannot double-finish', async () => {
    // Every completion mail fails at first: all three deliveries stay pending.
    const id = await completedWithCc({
      send: async (msg) => {
        if (msg.meta.kind === 'completed') throw new Error('mail relay down')
        return realMailer.send(msg)
      },
    })
    expect(await counts()).toEqual({ 'dana@example.com': 0, 'ana@example.com': 0, 'cy@example.com': 0 })
    t.clock.advance(61_000)

    // Worker A claims the first delivery and hangs inside the mail adapter (the process dies there).
    const reached = gate()
    const hang = gate()
    const depsA: Deps = { ...t.deps, mailer: { send: async () => (reached.open(), await hang.opened) } }
    const a = dispatchCompletionMail(depsA, { limit: 1 })
    await reached.opened

    // After A's lease expires the job (another process) delivers everything, including A's row.
    t.clock.advance(6 * 60_000)
    expect(await dispatchCompletionMail(t.deps)).toBe(3)
    hang.open()
    await a
    expect(await counts()).toEqual({ 'dana@example.com': 1, 'ana@example.com': 1, 'cy@example.com': 1 })
    const rows = await t.deps.db.select().from(completionDeliveries).where(eq(completionDeliveries.envelopeId, id))
    expect(rows.map((r) => r.status)).toEqual(['sent', 'sent', 'sent'])
    expect(await dispatchCompletionMail(t.deps)).toBe(0)
    // The recipient links from the failed attempts were revoked; the delivered ones work.
    expect((await json<SignerView>(await signer(t, await tokenFor(t, 'ana@example.com', 'completed')), 200)).state).toBe('envelope_completed')
  })
})

describe('#67 originals are verified against their frozen digests before stamping', () => {
  async function expectIntegrityStop(id: string) {
    expect(await completeEnvelope(t.deps, id)).toBe('integrity_failed')
    const row = await envelopeRow(id)
    expect(row).toMatchObject({ status: 'sent', completedFileId: null })
    expect(await completionFiles(id)).toHaveLength(0)
    const [c] = await t.deps.db.select().from(envelopeCompletions).where(eq(envelopeCompletions.envelopeId, id))
    expect(c?.failure).toBe('integrity')
    expect(await retryPendingCompletions(t.deps)).toBe(0) // retries stop
    expect(await completeEnvelope(t.deps, id)).toBe('integrity_failed')
    expect(await t.outbox({ kind: 'completed' })).toHaveLength(0)
  }

  it('a different (valid) PDF restored under the document key is never stamped or published', async () => {
    const id = await signedButNotCompleted()
    const [doc] = await t.deps.db.select().from(documents).where(eq(documents.envelopeId, id))
    await realStorage.put(storageKeys.document(id, doc!.id), await readFixture('multi-page'), 'application/pdf')
    await expectIntegrityStop(id)
  })

  it('rewriting the document metadata to match swapped bytes is still caught by the digest frozen at send', async () => {
    const id = await signedButNotCompleted()
    const [doc] = await t.deps.db.select().from(documents).where(eq(documents.envelopeId, id))
    const other = await readFixture('multi-page')
    const sha = await sha256Hex(other)
    await realStorage.put(storageKeys.document(id, doc!.id), other, 'application/pdf')
    await t.deps.db.update(documents).set({ sha256: sha }).where(eq(documents.id, doc!.id))
    await t.deps.db.update(files).set({ sha256: sha }).where(eq(files.id, doc!.fileId))
    await expectIntegrityStop(id)
  })

  it('a swapped signature mark is never stamped', async () => {
    const id = await signedButNotCompleted()
    const [sig] = await t.deps.db.select().from(signatures).where(eq(signatures.envelopeId, id))
    await realStorage.put(storageKeys.signature(id, sig!.id), new Uint8Array([137, 80, 78, 71, 1, 2, 3]), 'image/png')
    await expectIntegrityStop(id)
  })
})

describe('#79 completion mail never attaches the PDF for access-code recipients', () => {
  it('protected recipients get the link only; others get the attachment', async () => {
    const { envelope } = await readyDraft(
      t,
      dana,
      [
        { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1, accessCode: 'tulip-42' },
        { name: 'Ben Ito', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
      ],
      { extraFields: false },
    )
    await send(dana, envelope.id)
    const anaToken = await tokenFor(t, 'ana@example.com')
    const unlocked = await signer(t, anaToken, '/access-code', { json: { code: 'tulip-42' } })
    const cookie = unlocked.headers.getSetCookie().find((c) => c.startsWith('qs_signer='))!.split(';')[0]!
    await signAs(anaToken, cookie)
    await signAs(await tokenFor(t, 'ben@example.com'))
    expect((await envelopeRow(envelope.id)).status).toBe('completed')

    const [ana] = await t.outbox({ kind: 'completed', to: 'ana@example.com' })
    const [ben] = await t.outbox({ kind: 'completed', to: 'ben@example.com' })
    const [sender] = await t.outbox({ kind: 'completed', to: 'dana@example.com' })
    expect(ana!.attachments).toEqual([])
    expect(ana!.meta.links.download).toContain('/sign/')
    expect(ben!.attachments).toHaveLength(1)
    expect(sender!.attachments).toHaveLength(1)
    // The protected link still asks for the code.
    const view = await json<SignerView>(await signer(t, await tokenFor(t, 'ana@example.com', 'completed')), 200)
    expect(view.state).toBe('access_code_required')
  })

  it('attachment rule covers both size branches', () => {
    expect(completionAttachmentAllowed({ sizeBytes: ATTACH_MAX_BYTES, protectedRecipient: false })).toBe(true)
    expect(completionAttachmentAllowed({ sizeBytes: ATTACH_MAX_BYTES + 1, protectedRecipient: false })).toBe(false)
    expect(completionAttachmentAllowed({ sizeBytes: 1000, protectedRecipient: true })).toBe(false)
    expect(completionAttachmentAllowed({ sizeBytes: ATTACH_MAX_BYTES + 1, protectedRecipient: true })).toBe(false)
  })
})

describe('#129 completion mail never attaches the PDF for recipients a plugin verifies (SMS, ID checks)', () => {
  async function twoSigners() {
    const { envelope } = await readyDraft(
      t,
      dana,
      [
        { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
        { name: 'Ben Ito', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
      ],
      { extraFields: false },
    )
    await send(dana, envelope.id)
    return envelope
  }

  it('recipients the verification hook reports as protected get the link only', async () => {
    const asked: { recipientId: string; envelopeId: string; workspaceId: string }[] = []
    const envelope = await twoSigners()
    const ana = envelope.recipients.find((r) => r.email === 'ana@example.com')!
    const ben = envelope.recipients.find((r) => r.email === 'ben@example.com')!
    t.deps.hooks.recipientVerificationRequired = async (input) => {
      asked.push(input)
      return input.recipientId === ana.id
    }
    await signAs(await tokenFor(t, 'ana@example.com'))
    await signAs(await tokenFor(t, 'ben@example.com'))
    expect((await envelopeRow(envelope.id)).status).toBe('completed')

    const [anaMail] = await t.outbox({ kind: 'completed', to: 'ana@example.com' })
    const [benMail] = await t.outbox({ kind: 'completed', to: 'ben@example.com' })
    const [sender] = await t.outbox({ kind: 'completed', to: 'dana@example.com' })
    expect(anaMail!.attachments).toEqual([])
    expect(anaMail!.meta.links.download).toContain('/sign/')
    expect(benMail!.attachments).toHaveLength(1)
    expect(sender!.attachments).toHaveLength(1)
    // Asked once per recipient (never for the sender), with the envelope's own ids.
    const { workspaceId } = await envelopeRow(envelope.id)
    expect(asked.map((a) => a.recipientId).sort()).toEqual([ana.id, ben.id].sort())
    for (const a of asked) expect(a).toMatchObject({ envelopeId: envelope.id, workspaceId })
  })

  it('the certificate lists the SMS code only for the recipient whose audit trail shows one', () => {
    const smsVerified = (recipientId: string) => ({ type: 'recipient.sms_verified', actor: { type: 'recipient', id: recipientId, label: 'x' }, data: { recipientId } }) as unknown as AuditEvent
    const events = [smsVerified('rcp_ana')]
    expect(authenticationOf({ id: 'rcp_ana', accessCodeHash: null }, events)).toEqual(['email_link', 'sms_code'])
    expect(authenticationOf({ id: 'rcp_ana', accessCodeHash: 'h' }, events)).toEqual(['email_link', 'access_code', 'sms_code'])
    expect(authenticationOf({ id: 'rcp_ben', accessCodeHash: null }, events)).toEqual(['email_link'])
  })

  it('fails closed: when the hook throws, the recipient gets the link only and the mail still goes out', async () => {
    const envelope = await twoSigners()
    t.deps.hooks.recipientVerificationRequired = async () => {
      throw new Error('plugin database unavailable')
    }
    await signAs(await tokenFor(t, 'ana@example.com'))
    await signAs(await tokenFor(t, 'ben@example.com'))
    expect((await envelopeRow(envelope.id)).status).toBe('completed')
    for (const to of ['ana@example.com', 'ben@example.com']) {
      const [mail] = await t.outbox({ kind: 'completed', to })
      expect(mail!.attachments, to).toEqual([])
    }
    expect((await t.outbox({ kind: 'completed', to: 'dana@example.com' }))[0]!.attachments).toHaveLength(1)
  })
})

describe('#153 the certificate records whether a signer used the emailed link or their Quillsign account', () => {
  it('audits dashboard Sign now as account_session and labels only that signer Quillsign account', async () => {
    const { envelope } = await readyDraft(
      t,
      dana,
      [
        { name: 'Dana Okafor', email: 'dana@example.com', role: 'signer', routingOrder: 1 },
        { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 2 },
      ],
      { extraFields: false },
    )
    await send(dana, envelope.id)
    await verifyEmail(t, dana.user.id)
    const { url } = await json<{ url: string }>(await dana.request(`/api/envelopes/${envelope.id}/sign-link`, { method: 'POST', json: {} }), 200)
    certificateInputs.length = 0
    await signAs(url.split('/sign/')[1]!) // Dana: dashboard Sign now
    await signAs(await tokenFor(t, 'ana@example.com')) // Ana: emailed link
    expect((await envelopeRow(envelope.id)).status).toBe('completed')

    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelope.id}/audit`), 200)
    expect(trail.chain.valid).toBe(true)
    const recipientIdOf = (email: string) => trail.events.find((e) => e.type === 'recipient.invited' && e.data.email === email)!.data.recipientId
    const danaId = recipientIdOf('dana@example.com')
    const anaId = recipientIdOf('ana@example.com')
    const of = (type: string, id: unknown) => trail.events.find((e) => e.type === type && e.data.recipientId === id)!
    for (const type of ['recipient.viewed', 'recipient.consented', 'recipient.signed']) {
      expect(of(type, danaId).data).toMatchObject({ authentication: 'account_session', signingTokenId: expect.stringMatching(/^tok_/) })
      expect(of(type, anaId).data.authentication).toBeUndefined()
    }

    const cert = certificateInputs.at(-1)!
    expect(cert.recipients.find((r) => r.email === 'dana@example.com')!.authentication).toEqual(['account_session'])
    expect(cert.recipients.find((r) => r.email === 'ana@example.com')!.authentication).toEqual(['email_link'])
  })

  it('authenticationOf reads account_session only from that recipient\'s signature event', () => {
    const ev = (type: string, data: Record<string, unknown>) => ({ type, actor: { type: 'recipient', id: 'x', label: 'x' }, data }) as unknown as AuditEvent
    const signedViaAccount = ev('recipient.signed', { recipientId: 'rcp_dana', authentication: 'account_session' })
    const events = [signedViaAccount, ev('recipient.sms_verified', { recipientId: 'rcp_dana' }), ev('recipient.signed', { recipientId: 'rcp_ana' })]
    expect(authenticationOf({ id: 'rcp_dana', accessCodeHash: 'h' }, events)).toEqual(['account_session', 'access_code', 'sms_code'])
    expect(authenticationOf({ id: 'rcp_ana', accessCodeHash: null }, events)).toEqual(['email_link'])
    // Opening from the dashboard without signing there is not enough: the signature decides.
    const viewedOnly = [ev('recipient.viewed', { recipientId: 'rcp_ana', authentication: 'account_session' }), ev('recipient.signed', { recipientId: 'rcp_ana' })]
    expect(authenticationOf({ id: 'rcp_ana', accessCodeHash: null }, viewedOnly)).toEqual(['email_link'])
    expect(authenticationOf({ id: 'rcp_ana', accessCodeHash: null }, [ev('recipient.signed', { recipientId: 'rcp_ana', authentication: 'embedded' })])).toEqual(['email_link'])
  })
})
