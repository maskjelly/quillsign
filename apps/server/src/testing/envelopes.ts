import { newId, type EnvelopeStatus } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import type { Deps } from '../platform/context'
import { storageKeys } from '../platform/storage/index'
import { documents, envelopes, fields, recipients } from '../modules/envelopes/schema'
import { storeFile } from '../modules/files/service'
import { signatures } from '../modules/signing/schema'

// Direct DB seeding of a finished envelope with real stored blobs (original, completed, certificate, signature),
// for retention tests in apps/server and ee/server (task #100). Skips the signing flow, so it is fast.

export interface SeededEnvelope {
  envelopeId: string
  documentId: string
  /** storage keys of every seeded blob */
  keys: string[]
  originalSha256: string
  completedSha256: string | null
}

export async function seedFinishedEnvelope(
  deps: Pick<Deps, 'db' | 'storage' | 'clock' | 'log'>,
  input: { workspaceId: string; userId: string; status?: EnvelopeStatus; finishedAt?: Date; title?: string },
): Promise<SeededEnvelope> {
  const status = input.status ?? 'completed'
  const at = input.finishedAt ?? deps.clock()
  const envelopeId = newId('env')
  const documentId = newId('doc')
  const recipientId = newId('rcp')
  const signatureId = newId('sig')
  const enc = (s: string) => new TextEncoder().encode(s)
  const wsId = input.workspaceId

  await deps.db.insert(envelopes).values({
    id: envelopeId,
    workspaceId: wsId,
    createdBy: input.userId,
    title: input.title ?? 'Seeded agreement',
    status,
    sentAt: at,
    completedAt: status === 'completed' ? at : null,
    declinedAt: status === 'declined' ? at : null,
    voidedAt: status === 'voided' ? at : null,
    expiredAt: status === 'expired' ? at : null,
    createdAt: at,
    updatedAt: at,
  })
  const original = await storeFile(deps, deps.db, {
    workspaceId: wsId,
    storageKey: storageKeys.document(envelopeId, documentId),
    bytes: enc(`%PDF-1.7 original ${envelopeId}`),
    contentType: 'application/pdf',
  })
  await deps.db.insert(documents).values({
    id: documentId,
    envelopeId,
    position: 0,
    filename: 'agreement.pdf',
    fileId: original.id,
    sha256: original.sha256,
    pageCount: 1,
    pages: [{ width: 612, height: 792, rotation: 0 }],
    createdAt: at,
  })
  await deps.db.insert(recipients).values({
    id: recipientId,
    envelopeId,
    name: 'Ana Silva',
    email: 'ana@example.com',
    role: 'signer',
    routingOrder: 1,
    colorIndex: 0,
    status: status === 'completed' ? 'signed' : 'sent',
    createdAt: at,
    updatedAt: at,
  })
  const keys = [original.storageKey]
  let completedSha256: string | null = null
  if (status === 'completed') {
    const sig = await storeFile(deps, deps.db, {
      workspaceId: wsId,
      storageKey: storageKeys.signature(envelopeId, signatureId),
      bytes: enc(`png ${signatureId}`),
      contentType: 'image/png',
    })
    await deps.db.insert(signatures).values({
      id: signatureId,
      envelopeId,
      recipientId,
      kind: 'signature',
      method: 'draw',
      fileId: sig.id,
      sha256: sig.sha256,
      width: 1,
      height: 1,
      createdAt: at,
    })
    await deps.db.insert(fields).values({
      id: newId('fld'),
      envelopeId,
      documentId,
      recipientId,
      kind: 'text',
      page: 0,
      x: 10,
      y: 10,
      w: 100,
      h: 20,
      value: 'Account number 12345',
      filledAt: at,
    })
    const completed = await storeFile(deps, deps.db, {
      workspaceId: wsId,
      storageKey: storageKeys.completed(envelopeId),
      bytes: enc(`%PDF-1.7 completed ${envelopeId}`),
      contentType: 'application/pdf',
    })
    const certificate = await storeFile(deps, deps.db, {
      workspaceId: wsId,
      storageKey: storageKeys.certificate(envelopeId),
      bytes: enc(`%PDF-1.7 certificate ${envelopeId}`),
      contentType: 'application/pdf',
    })
    completedSha256 = completed.sha256
    await deps.db
      .update(envelopes)
      .set({ completedFileId: completed.id, certificateFileId: certificate.id, completedSha256: completed.sha256, certificateSha256: certificate.sha256 })
      .where(eq(envelopes.id, envelopeId))
    keys.push(sig.storageKey, completed.storageKey, certificate.storageKey)
  }
  return { envelopeId, documentId, keys, originalSha256: original.sha256, completedSha256 }
}
