import { asc, eq, inArray } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { users } from '../auth/schema'
import { files } from '../files/schema'
import { signatures } from '../signing/schema'
import { documents, envelopes, fields, recipients } from './schema'

// Loads an envelope with all of its children in a few queries (sender view, signer view, completion).

export type EnvelopeRow = typeof envelopes.$inferSelect
export type DocumentRow = typeof documents.$inferSelect & { sizeBytes: number }
export type RecipientRow = typeof recipients.$inferSelect
export type FieldRow = typeof fields.$inferSelect
export type SignatureRow = typeof signatures.$inferSelect

export interface EnvelopeAggregate {
  envelope: EnvelopeRow
  /** closed: the account was deleted (users.deleted_at, task #113); never mail it (task #202). */
  sender: { id: string; name: string; email: string; emailVerified: boolean; closed: boolean }
  documents: DocumentRow[]
  recipients: RecipientRow[]
  fields: FieldRow[]
  signatures: SignatureRow[]
}

export async function getEnvelopeRow(db: Db | Tx, envelopeId: string): Promise<EnvelopeRow> {
  const [row] = await db.select().from(envelopes).where(eq(envelopes.id, envelopeId)).limit(1)
  if (!row) throw new AppError('not_found', 'Envelope not found.')
  return row
}

export async function loadRecipients(db: Db | Tx, envelopeId: string): Promise<RecipientRow[]> {
  return db
    .select()
    .from(recipients)
    .where(eq(recipients.envelopeId, envelopeId))
    .orderBy(asc(recipients.position), asc(recipients.createdAt), asc(recipients.id))
}

export async function loadDocuments(db: Db | Tx, envelopeId: string): Promise<DocumentRow[]> {
  const rows = await db
    .select({ doc: documents, sizeBytes: files.sizeBytes })
    .from(documents)
    .innerJoin(files, eq(files.id, documents.fileId))
    .where(eq(documents.envelopeId, envelopeId))
    .orderBy(asc(documents.position))
  return rows.map((r) => ({ ...r.doc, sizeBytes: r.sizeBytes }))
}

export async function loadAggregate(db: Db | Tx, envelopeOrId: string | EnvelopeRow): Promise<EnvelopeAggregate> {
  const envelope = typeof envelopeOrId === 'string' ? await getEnvelopeRow(db, envelopeOrId) : envelopeOrId
  const [senderRows, docs, recips, fieldRows, sigs] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, email: users.email, emailVerifiedAt: users.emailVerifiedAt, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, envelope.createdBy))
      .limit(1),
    loadDocuments(db, envelope.id),
    loadRecipients(db, envelope.id),
    db.select().from(fields).where(eq(fields.envelopeId, envelope.id)).orderBy(asc(fields.documentId), asc(fields.page), asc(fields.y), asc(fields.x)),
    db.select().from(signatures).where(eq(signatures.envelopeId, envelope.id)),
  ])
  const s = senderRows[0]
  const sender = s
    ? { id: s.id, name: s.name, email: s.email, emailVerified: s.emailVerifiedAt !== null, closed: s.deletedAt !== null }
    : { id: envelope.createdBy, name: 'Unknown sender', email: '', emailVerified: false, closed: false }
  return { envelope, sender, documents: docs, recipients: recips, fields: fieldRows, signatures: sigs }
}

/** Recipients of several envelopes at once (list view). */
export async function recipientsByEnvelope(db: Db | Tx, envelopeIds: string[]): Promise<Map<string, RecipientRow[]>> {
  const map = new Map<string, RecipientRow[]>()
  if (envelopeIds.length === 0) return map
  const rows = await db
    .select()
    .from(recipients)
    .where(inArray(recipients.envelopeId, envelopeIds))
    .orderBy(asc(recipients.position), asc(recipients.createdAt), asc(recipients.id))
  for (const r of rows) {
    const list = map.get(r.envelopeId) ?? []
    list.push(r)
    map.set(r.envelopeId, list)
  }
  return map
}
