import { randomUUID } from 'node:crypto'
import { newId, type AuditEvent, type CertificateAuthMethod, type CertificateInput } from '@quillsign/core'
import { certificatePageSizeFor, fieldsToStampItems } from '@quillsign/core/completion'
import { loadFontSet } from '@quillsign/core/fonts-node'
import { and, eq, exists, gt, isNotNull, lt, not, notExists, or, sql, type SQL } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { assertStorageKey } from '../../platform/storage/index'
import { AuditIntegrityError, certifiedEvents, NO_REQUEST, recordEvent, runInTx, SYSTEM_ACTOR } from '../audit/service'
import { getEnvelopeRow, loadAggregate, type EnvelopeAggregate } from '../envelopes/load'
import { envelopes, recipients } from '../envelopes/schema'
import { iso, toField } from '../envelopes/serialize'
import { FileIntegrityError, readFileById } from '../files/service'
import { files } from '../files/schema'
import { consents } from '../signing/schema'
import { CompletionIntegrityError, findIntegrityProblems } from './integrity'
import { dispatchCompletionMail, enqueueCompletionMail } from './mail'
import { PdfFlattenError } from '@quillsign/core/pdf/errors'
import { envelopeCompletions, type CompletionFailure } from './schema'
import { MAX_COMPLETION_ATTEMPTS } from './status'
import { renderCompletionBounded } from './render-pool'
import { sealIdentity, sealInfo } from '../seal/keys'
import type { SealRequest } from '../seal/pades'

// Completion (docs/ARCHITECTURE.md §6.5, decision product:certificate). Runs in-process after the last signature
// and from the retry job; any number of workers may call it at once:
// 1. claim: one conditional write takes the envelope's completion lease (status sent, all signers signed, under
//    the attempt cap, no live lease, no integrity failure) and counts the attempt; everyone else backs off;
// 2. verify: originals and marks read back from storage must match their frozen digests (#67);
// 3. render + store under attempt-specific keys, so a stale worker can never overwrite published bytes (#61);
// 4. publish: one transaction, only while the lease is still ours: files rows, envelope -> completed, the
//    envelope.completed audit event and the completion-mail outbox rows (#66);
// 5. mail: dispatch the outbox (retried by the completion-mail job on failure or crash).
// A failed attempt releases its lease and deletes its unpublished blobs; a crashed one's lease simply expires.

// Deterministic failures stop retries (envelope_completions.failure, shown to the sender as
// Envelope.completionProblem, completion/status.ts): integrity failures, and documents whose form cannot be
// flattened (PdfFlattenError, #117).
export { MAX_COMPLETION_ATTEMPTS }
/** How long one attempt may render before another worker may take over (its publish then fails). */
export const COMPLETION_LEASE_MS = 10 * 60_000

export type CompletionOutcome =
  | 'completed'
  | 'not_ready'
  | 'already_completed'
  /** another worker holds the lease */
  | 'in_progress'
  /** stored bytes or audit history failed verification; retries stop until an operator intervenes */
  | 'integrity_failed'
  /** a document's form cannot be flattened (PdfFlattenError); retries stop, the sender must void and resend */
  | 'render_failed'
  /** MAX_COMPLETION_ATTEMPTS used up */
  | 'gave_up'

/** Attempt-specific blob keys: completed/<envelope>/<attempt>.pdf and certificates/<envelope>/<attempt>.pdf. */
function attemptKeys(envelopeId: string, attemptId: string) {
  const keys = { completed: `completed/${envelopeId}/${attemptId}.pdf`, certificate: `certificates/${envelopeId}/${attemptId}.pdf` }
  assertStorageKey(keys.completed)
  assertStorageKey(keys.certificate)
  return keys
}

/** SQL: the envelope (outer `envelopes` row) has at least one signer and every signer signed. */
export function allSignersSigned(db: Db | Tx): SQL {
  const signerOf = (cond: SQL) =>
    db.select({ one: sql`1` }).from(recipients).where(and(eq(recipients.envelopeId, envelopes.id), eq(recipients.role, 'signer'), cond))
  return and(exists(signerOf(eq(recipients.status, 'signed'))), notExists(signerOf(sql`${recipients.status} <> 'signed'`)))!
}

/** SQL: the envelope's completion is blocked (live lease of another attempt, or a recorded integrity failure). */
function completionBlocked(db: Db | Tx, now: Date): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(envelopeCompletions)
      .where(
        and(
          eq(envelopeCompletions.envelopeId, envelopes.id),
          or(isNotNull(envelopeCompletions.failure), and(isNotNull(envelopeCompletions.leaseId), gt(envelopeCompletions.leaseUntil, now))),
        ),
      ),
  )
}

/** Envelopes the retry job should attempt: sent, all signed, under the cap, not blocked. */
export function completionDueWhere(db: Db | Tx, now: Date): SQL {
  return and(
    eq(envelopes.status, 'sent'),
    lt(envelopes.completionAttempts, MAX_COMPLETION_ATTEMPTS),
    allSignersSigned(db),
    not(completionBlocked(db, now)),
  )!
}

/** Take the completion lease. Returns the lease id, or null when this worker must not render. */
async function claimCompletion(deps: Deps, envelopeId: string): Promise<{ leaseId: string } | null> {
  const leaseId = randomUUID()
  return runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const [claimed] = await tx
      .update(envelopes)
      .set({ completionAttempts: sql`${envelopes.completionAttempts} + 1` })
      .where(and(eq(envelopes.id, envelopeId), completionDueWhere(tx, now)))
      .returning({ id: envelopes.id })
    if (!claimed) return null
    const lease = { leaseId, leaseUntil: new Date(now.getTime() + COMPLETION_LEASE_MS), lastError: null, updatedAt: now }
    await tx
      .insert(envelopeCompletions)
      .values({ envelopeId, ...lease, createdAt: now })
      .onConflictDoUpdate({ target: envelopeCompletions.envelopeId, set: lease })
    return { leaseId }
  })
}

/** Why a claim was refused (informational; the claim itself is the authority). */
async function refusalReason(deps: Deps, envelopeId: string): Promise<CompletionOutcome> {
  const env = await getEnvelopeRow(deps.db, envelopeId)
  if (env.status === 'completed') return 'already_completed'
  if (env.status !== 'sent') return 'not_ready'
  const [c] = await deps.db.select().from(envelopeCompletions).where(eq(envelopeCompletions.envelopeId, envelopeId)).limit(1)
  if (c?.failure) return c.failure === 'unrenderable' ? 'render_failed' : 'integrity_failed'
  if (c?.leaseId && c.leaseUntil && c.leaseUntil.getTime() > deps.clock().getTime()) return 'in_progress'
  if (env.completionAttempts >= MAX_COMPLETION_ATTEMPTS) return 'gave_up'
  return 'not_ready'
}

interface StopReason {
  failure: CompletionFailure | null
  /** 'unrenderable': the document at fault, also recorded as envelope.completion_failed in the audit trail. */
  document?: { id: string; index: number; filename: string }
}

/** Deterministic failures stop retries; anything else (storage, DB, render limits, crash) stays retryable. */
function stopReason(err: unknown, agg: EnvelopeAggregate | null): StopReason {
  // FileIntegrityError: readFileById refused a blob that no longer matches its files row (task #195).
  if (err instanceof CompletionIntegrityError || err instanceof AuditIntegrityError || err instanceof FileIntegrityError) return { failure: 'integrity' }
  if (err instanceof PdfFlattenError) {
    const doc = agg?.documents[err.documentIndex]
    return { failure: 'unrenderable', document: doc ? { id: doc.id, index: err.documentIndex, filename: doc.filename } : undefined }
  }
  return { failure: null }
}

/** Give the lease back (only if still ours), recording why the attempt stopped. */
async function releaseCompletion(deps: Deps, envelopeId: string, leaseId: string, error: string, stop: StopReason): Promise<void> {
  await runInTx(deps.db, async (tx) => {
    const [released] = await tx
      .update(envelopeCompletions)
      .set({
        leaseId: null,
        leaseUntil: null,
        lastError: error.slice(0, 1000),
        failure: stop.failure,
        failedDocumentId: stop.document?.id ?? null,
        updatedAt: deps.clock(),
      })
      .where(and(eq(envelopeCompletions.envelopeId, envelopeId), eq(envelopeCompletions.leaseId, leaseId)))
      .returning({ envelopeId: envelopeCompletions.envelopeId })
    // Only the lease holder records the stop, so the event is written once even with overlapping workers.
    if (released && stop.failure === 'unrenderable') {
      await recordEvent(deps, tx, {
        envelopeId,
        type: 'envelope.completion_failed',
        actor: SYSTEM_ACTOR,
        meta: NO_REQUEST,
        data: {
          reason: 'unrenderable',
          documentId: stop.document?.id ?? null,
          documentIndex: stop.document?.index ?? null,
          filename: stop.document?.filename ?? null,
        },
      })
    }
  })
}

/**
 * How the recipient proved who they are, for the certificate: the email link, or their Quillsign account when the
 * audit trail shows they signed from the dashboard ("Sign now", recipient.signed data.authentication
 * 'account_session', task #153); the access code when one was set; the SMS code when the audit trail shows they
 * entered one (ee SMS verification, task #129).
 */
export function authenticationOf(r: { id: string; accessCodeHash: string | null }, events: AuditEvent[]): CertificateAuthMethod[] {
  const signedViaAccount = events.some(
    (e) => e.type === 'recipient.signed' && e.data.recipientId === r.id && e.data.authentication === 'account_session',
  )
  const methods: CertificateAuthMethod[] = [signedViaAccount ? 'account_session' : 'email_link']
  if (r.accessCodeHash) methods.push('access_code')
  if (events.some((e) => e.type === 'recipient.sms_verified' && e.data.recipientId === r.id)) methods.push('sms_code')
  return methods
}

async function certificateInputFor(
  deps: Deps,
  agg: EnvelopeAggregate,
  events: AuditEvent[],
  completedAt: Date,
  marks: Map<string, Uint8Array>,
): Promise<CertificateInput> {
  const { envelope } = agg
  const consentRows = await deps.db.select().from(consents).where(eq(consents.envelopeId, envelope.id))
  const signatureOf = (recipientId: string) => {
    const sig = agg.signatures.find((s) => s.recipientId === recipientId && s.kind === 'signature')
    return sig ? (marks.get(sig.id) ?? null) : null
  }
  return {
    envelope: {
      id: envelope.id,
      title: envelope.title,
      createdAt: envelope.createdAt.toISOString(),
      sentAt: (envelope.sentAt ?? envelope.createdAt).toISOString(),
      completedAt: completedAt.toISOString(),
    },
    sender: { id: agg.sender.id, name: agg.sender.name, email: agg.sender.email },
    documents: agg.documents.map((d) => ({ filename: d.filename, pageCount: d.pageCount, sha256: d.sha256 })),
    completedSha256: null,
    recipients: agg.recipients.map((r) => {
      const consent = consentRows.filter((c) => c.recipientId === r.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
      return {
        name: r.name,
        email: r.email,
        role: r.role,
        routingOrder: r.routingOrder,
        authentication: authenticationOf(r, events),
        consent: consent ? { at: consent.createdAt.toISOString(), disclosureVersion: consent.disclosureVersion, disclosureSha256: consent.disclosureSha256 } : null,
        viewedAt: iso(r.viewedAt),
        signedAt: iso(r.signedAt),
        declinedAt: iso(r.declinedAt),
        ip: r.signIp,
        userAgent: r.signUserAgent,
        signaturePng: signatureOf(r.id),
      }
    }),
    events,
    auditHeadHash: events.at(-1)?.hash ?? '0'.repeat(64),
    verifyUrl: `${deps.config.appUrl}/verify`,
    branding: await deps.hooks.branding(envelope.workspaceId).catch(() => null),
  }
}

/** Read originals and marks back from storage and refuse to go on unless they match their frozen digests. */
async function loadVerifiedInputs(deps: Deps, agg: EnvelopeAggregate, events: AuditEvent[]) {
  const marks = await Promise.all(
    agg.signatures.map(async (s) => {
      const { file, bytes } = await readFileById(deps, deps.db, s.fileId)
      return { id: s.id, recipientId: s.recipientId, sha256: s.sha256, fileSha256: file.sha256, bytes }
    }),
  )
  const documents = await Promise.all(
    agg.documents.map(async (d) => {
      const { file, bytes } = await readFileById(deps, deps.db, d.fileId)
      return { id: d.id, sha256: d.sha256, fileSha256: file.sha256, bytes }
    }),
  )
  const problems = await findIntegrityProblems({ events, documents, marks })
  if (problems.length) throw new CompletionIntegrityError(problems)
  return { marks: new Map(marks.map((m) => [m.id, m.bytes])), documents: new Map(documents.map((d) => [d.id, d.bytes])) }
}

interface Rendered {
  completedAt: Date
  completedBytes: Uint8Array
  completedSha256: string
  certificateBytes: Uint8Array
  certificateSha256: string
}

/** The PAdES seal for this completion, or null (logged) when the instance cannot seal (no P12, no secret key). */
async function sealRequestFor(deps: Deps, signingTime: Date): Promise<SealRequest | null> {
  const identity = await sealIdentity(deps)
  if (!identity) {
    deps.log.error('completed PDFs are not sealed: set QUILLSIGN_SECRET_KEY or QUILLSIGN_SEAL_P12 (docs/SELF_HOSTING.md)')
    return null
  }
  return { credentials: identity.credentials, info: sealInfo(deps), signingTime }
}

async function render(deps: Deps, agg: EnvelopeAggregate): Promise<Rendered> {
  const env = agg.envelope
  const events = await certifiedEvents(deps.db, env.id) // refuses a broken or truncated chain (#87)
  const inputs = await loadVerifiedInputs(deps, agg, events)
  const fonts = await loadFontSet()
  const completedAt = deps.clock()
  const certificate = await certificateInputFor(deps, agg, events, completedAt, inputs.marks)
  const apiFields = agg.fields.map(toField)
  const documents = agg.documents.map((d) => ({
    bytes: inputs.documents.get(d.id)!,
    items: fieldsToStampItems(apiFields.filter((f) => f.documentId === d.id), inputs.marks),
  }))
  // White label (#166) drops 'Generated by Quillsign' from the certificate footer.
  const certificateOptions = { pageSize: certificatePageSizeFor(agg.documents[0]?.pages[0]), whiteLabel: certificate.branding?.whiteLabel === true }
  // Stamping, flattening, merging and both certificates run in a bounded worker (#154): heap cap + deadline,
  // off the event loop. PdfFlattenError is re-thrown here as itself; limits throw CompletionRenderLimitError.
  // Both PDFs are PAdES-sealed in the worker as their last step (modules/seal, completion-render.worker.ts).
  const seal = await sealRequestFor(deps, completedAt)
  const out = await renderCompletionBounded(
    { envelopeId: env.id, title: env.title, documents, certificate, fonts, certificateOptions, completedAt, seal },
    (message) => deps.log.warn('completion stamping warning', { envelopeId: env.id, message }),
  )
  return { completedAt, ...out }
}

/** Thrown inside the publish transaction to roll it back when the envelope left `sent` underneath us. */
class PublishAborted extends Error {}

/** Publish the attempt's blobs, flip the envelope and enqueue mail, atomically and only while the lease is ours. */
async function publish(
  deps: Deps,
  agg: EnvelopeAggregate,
  leaseId: string,
  keys: { completed: string; certificate: string },
  out: Rendered,
): Promise<boolean> {
  const env = agg.envelope
  try {
    return await runInTx(deps.db, async (tx) => {
      const [lease] = await tx
        .update(envelopeCompletions)
        .set({ leaseId: null, leaseUntil: null, lastError: null, publishedAt: out.completedAt, updatedAt: out.completedAt })
        .where(and(eq(envelopeCompletions.envelopeId, env.id), eq(envelopeCompletions.leaseId, leaseId)))
        .returning({ envelopeId: envelopeCompletions.envelopeId })
      if (!lease) return false // lease expired and another attempt took over: it owns the outcome

      const fileRow = (storageKey: string, bytes: Uint8Array, sha256: string) => ({
        id: newId('fil'),
        workspaceId: env.workspaceId,
        storageKey,
        contentType: 'application/pdf',
        sizeBytes: bytes.byteLength,
        sha256,
        createdAt: out.completedAt,
      })
      const completedFile = fileRow(keys.completed, out.completedBytes, out.completedSha256)
      const certificateFile = fileRow(keys.certificate, out.certificateBytes, out.certificateSha256)
      await tx.insert(files).values([completedFile, certificateFile])

      const [done] = await tx
        .update(envelopes)
        .set({
          status: 'completed',
          completedAt: out.completedAt,
          completedFileId: completedFile.id,
          certificateFileId: certificateFile.id,
          completedSha256: out.completedSha256,
          certificateSha256: out.certificateSha256,
          updatedAt: out.completedAt,
        })
        .where(and(eq(envelopes.id, env.id), eq(envelopes.status, 'sent')))
        .returning({ id: envelopes.id })
      if (!done) throw new PublishAborted()
      await recordEvent(deps, tx, {
        envelopeId: env.id,
        type: 'envelope.completed',
        actor: SYSTEM_ACTOR,
        meta: NO_REQUEST,
        data: { completedSha256: out.completedSha256, certificateSha256: out.certificateSha256, documentSha256s: agg.documents.map((d) => d.sha256) },
      })
      await enqueueCompletionMail(deps, tx, { envelopeId: env.id, sender: agg.sender, recipients: agg.recipients })
      return true
    })
  } catch (err) {
    if (err instanceof PublishAborted) return false
    throw err
  }
}

async function deleteBlobs(deps: Deps, keys: string[]): Promise<void> {
  for (const key of keys) await deps.storage.delete(key).catch((err) => deps.log.warn('unpublished completion blob not deleted', { key, err }))
}

export async function completeEnvelope(deps: Deps, envelopeId: string): Promise<CompletionOutcome> {
  const env = await getEnvelopeRow(deps.db, envelopeId)
  if (env.status === 'completed') return 'already_completed'
  if (env.status !== 'sent') return 'not_ready'

  const claim = await claimCompletion(deps, envelopeId)
  if (!claim) return refusalReason(deps, envelopeId)
  const { leaseId } = claim
  const keys = attemptKeys(envelopeId, leaseId)
  const written: string[] = []
  let published = false
  let agg: EnvelopeAggregate | null = null
  try {
    agg = await loadAggregate(deps.db, envelopeId)
    const out = await render(deps, agg)
    await deps.storage.put(keys.completed, out.completedBytes, 'application/pdf')
    written.push(keys.completed)
    await deps.storage.put(keys.certificate, out.certificateBytes, 'application/pdf')
    written.push(keys.certificate)
    published = await publish(deps, agg, leaseId, keys, out)
  } catch (err) {
    await deleteBlobs(deps, [keys.completed, keys.certificate])
    const stop = stopReason(err, agg)
    await releaseCompletion(deps, envelopeId, leaseId, err instanceof Error ? err.message : String(err), stop).catch(
      (releaseErr) => deps.log.error('completion lease release failed', { envelopeId, err: releaseErr }),
    )
    if (stop.failure === 'integrity') {
      deps.log.error('completion stopped: integrity check failed', { envelopeId, err })
      return 'integrity_failed'
    }
    if (stop.failure === 'unrenderable') {
      deps.log.error('completion stopped: a document cannot be flattened', { envelopeId, documentId: stop.document?.id, err })
      return 'render_failed'
    }
    throw err
  }
  if (!published) {
    // Lost the lease or the envelope left `sent`: our blobs were never referenced.
    await deleteBlobs(deps, written)
    return refusalReason(deps, envelopeId)
  }
  await dispatchCompletionMail(deps, { envelopeId }).catch((err) => deps.log.error('completion mail dispatch failed; will retry', { envelopeId, err }))
  return 'completed'
}
