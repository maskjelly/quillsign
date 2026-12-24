import { sha256Hex, type CertificateInput } from '@quillsign/core'
import { assembleCompletedPdf, buildCertificate, certificatePageSizeFor, fieldsToStampItems } from '@quillsign/core/completion'
import { isSigningComplete } from '@quillsign/core/envelope'
import { loadFontSet } from '@quillsign/core/fonts-node'
import { and, eq, sql } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { storageKeys } from '../../platform/storage/index'
import { listEvents, NO_REQUEST, recordEvent, runInTx, SYSTEM_ACTOR } from '../audit/service'
import { derivedFilename } from '../envelopes/documents'
import { getEnvelopeRow, loadAggregate, type EnvelopeAggregate } from '../envelopes/load'
import { envelopes } from '../envelopes/schema'
import { iso, toField } from '../envelopes/serialize'
import { envelopeUrl } from '../envelopes/service'
import { deleteFileByKey, readFileById, storeFile } from '../files/service'
import { notifyCompleted } from '../notifications/notify'
import { consents } from '../signing/schema'
import { issueSigningToken, signLink } from '../signing/tokens'

// Completion (docs/ARCHITECTURE.md §6.5, decision product:certificate). Idempotent: everything is re-derived
// from the DB. Stamps every document, merges them with the certificate appended, stores the completed PDF
// and a standalone certificate, flips the envelope to `completed` with its audit event in one transaction,
// then mails sender + every recipient. Runs in-process after the last signature and from the retry job.

/** Completion emails attach the PDF only up to this size (decision product:limits). */
const ATTACH_MAX_BYTES = 10 * 1024 * 1024
export const MAX_COMPLETION_ATTEMPTS = 5

export type CompletionOutcome = 'completed' | 'not_ready' | 'already_completed'

async function certificateInputFor(deps: Deps, agg: EnvelopeAggregate, completedAt: Date, marks: Map<string, Uint8Array>): Promise<CertificateInput> {
  const { envelope } = agg
  const events = await listEvents(deps.db, envelope.id)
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
        authentication: r.accessCodeHash ? ['email_link', 'access_code'] : ['email_link'],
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

export async function completeEnvelope(deps: Deps, envelopeId: string): Promise<CompletionOutcome> {
  const env = await getEnvelopeRow(deps.db, envelopeId)
  if (env.status === 'completed') return 'already_completed'
  if (env.status !== 'sent') return 'not_ready'
  const agg = await loadAggregate(deps.db, env)
  if (!isSigningComplete(agg.recipients)) return 'not_ready'

  await deps.db
    .update(envelopes)
    .set({ completionAttempts: sql`${envelopes.completionAttempts} + 1` })
    .where(eq(envelopes.id, env.id))

  const fonts = await loadFontSet()
  const marks = new Map<string, Uint8Array>()
  for (const s of agg.signatures) marks.set(s.id, (await readFileById(deps, deps.db, s.fileId)).bytes)

  const completedAt = deps.clock()
  const certificate = await certificateInputFor(deps, agg, completedAt, marks)
  const apiFields = agg.fields.map(toField)
  const documents = await Promise.all(
    agg.documents.map(async (d) => ({
      bytes: (await readFileById(deps, deps.db, d.fileId)).bytes,
      items: fieldsToStampItems(apiFields.filter((f) => f.documentId === d.id), marks),
    })),
  )
  const certificateOptions = { pageSize: certificatePageSizeFor(agg.documents[0]?.pages[0]) }

  const completedBytes = await assembleCompletedPdf({
    envelopeId: env.id,
    title: env.title,
    documents,
    certificate,
    fonts,
    certificateOptions,
    completedAt,
    onWarning: (message) => deps.log.warn('completion stamping warning', { envelopeId: env.id, message }),
  })
  const completedSha256 = await sha256Hex(completedBytes)
  const standalone = await buildCertificate({ ...certificate, completedSha256 }, { fonts, ...certificateOptions })

  // Fixed keys: clear leftovers of an earlier failed attempt first (the envelope never pointed at them).
  await deleteFileByKey(deps, deps.db, storageKeys.completed(env.id))
  await deleteFileByKey(deps, deps.db, storageKeys.certificate(env.id))
  const completedFile = await storeFile(deps, deps.db, {
    workspaceId: env.workspaceId,
    storageKey: storageKeys.completed(env.id),
    bytes: completedBytes,
    contentType: 'application/pdf',
  })
  const certificateFile = await storeFile(deps, deps.db, {
    workspaceId: env.workspaceId,
    storageKey: storageKeys.certificate(env.id),
    bytes: standalone.bytes,
    contentType: 'application/pdf',
  })

  const downloadUntil = new Date(completedAt.getTime() + deps.config.signerDownloadDays * 86_400_000)
  const result = await runInTx(deps.db, async (tx) => {
    const [done] = await tx
      .update(envelopes)
      .set({
        status: 'completed',
        completedAt,
        completedFileId: completedFile.id,
        certificateFileId: certificateFile.id,
        completedSha256,
        certificateSha256: certificateFile.sha256,
        updatedAt: completedAt,
      })
      .where(and(eq(envelopes.id, env.id), eq(envelopes.status, 'sent')))
      .returning()
    if (!done) return null
    await recordEvent(deps, tx, {
      envelopeId: env.id,
      type: 'envelope.completed',
      actor: SYSTEM_ACTOR,
      meta: NO_REQUEST,
      data: { completedSha256, certificateSha256: certificateFile.sha256, documentSha256s: agg.documents.map((d) => d.sha256) },
    })
    // Every recipient (signers and cc) gets a fresh download link valid for the download window.
    const links = new Map<string, string>()
    for (const r of agg.recipients) {
      if (r.email === agg.sender.email) continue // the sender downloads from the dashboard
      const token = await issueSigningToken(deps, tx, { envelopeId: env.id, recipientId: r.id, expiresAt: downloadUntil })
      links.set(r.id, signLink(deps.config.appUrl, token))
    }
    return { envelope: done, links }
  })
  if (!result) return 'already_completed'

  const attachment = completedBytes.byteLength <= ATTACH_MAX_BYTES ? { filename: derivedFilename(env.title, ' (signed)'), content: completedBytes } : null
  const branding = certificate.branding
  if (agg.sender.email) {
    await notifyCompleted(deps, {
      envelope: result.envelope,
      to: { name: agg.sender.name, email: agg.sender.email, userId: agg.sender.id },
      downloadUrl: envelopeUrl(deps, env.id),
      isSender: true,
      attachment,
      branding,
    })
  }
  for (const r of agg.recipients) {
    const url = result.links.get(r.id)
    if (!url) continue
    await notifyCompleted(deps, {
      envelope: result.envelope,
      to: { name: r.name, email: r.email, recipientId: r.id },
      downloadUrl: url,
      isSender: false,
      attachment,
      branding,
    })
  }
  return 'completed'
}
