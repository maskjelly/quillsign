import { newId } from '@quillsign/core'
import type { createTemplateRequestSchema, updateTemplateRequestSchema } from '@quillsign/core/api/schemas'
import { nextColorIndex } from '@quillsign/core/envelope'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { storageKeys } from '../../platform/storage/index'
import { runInTx } from '../audit/service'
import { checkLimit, entitlementsFor } from '../entitlements/index'
import { loadAggregate, type EnvelopeRow } from '../envelopes/load'
import { deleteFiles, readFileById, storeFile } from '../files/service'
import type { TemplateRow } from './load'
import { templateDocuments, templateFields, templateRoles, templates } from './schema'

// Personal templates (task #23): create (plan `templates` limit; optionally copied from an envelope), edit, delete.
// Documents, roles and fields have their own files; creating an envelope from a template is in instantiate.ts.

export async function touchTemplate(deps: Pick<Deps, 'clock'>, tx: Db | Tx, templateId: string): Promise<void> {
  await tx.update(templates).set({ updatedAt: deps.clock() }).where(eq(templates.id, templateId))
}

/** 402 quota_exceeded when the workspace already holds as many templates as its plan allows (free: 3). */
export async function assertCanCreateTemplate(deps: Deps, workspaceId: string): Promise<void> {
  const ent = await entitlementsFor(deps, workspaceId)
  await checkLimit(ent, 'templates')
}

type CreateInput = z.output<typeof createTemplateRequestSchema>

export async function createTemplate(deps: Deps, auth: AuthContext, input: CreateInput, source?: EnvelopeRow): Promise<string> {
  if (auth.role === 'viewer') throw new AppError('forbidden', 'Viewers cannot create templates.')
  await assertCanCreateTemplate(deps, auth.workspaceId)
  const now = deps.clock()
  const id = newId('tpl')
  await deps.db.insert(templates).values({
    id,
    workspaceId: auth.workspaceId,
    createdBy: auth.userId,
    title: input.title,
    subject: input.subject ?? (source ? source.subject : null),
    message: input.message ?? (source ? source.message : null),
    expiryDays: input.expiryDays !== undefined ? input.expiryDays : (source?.expiryDays ?? null),
    createdAt: now,
    updatedAt: now,
  })
  if (source) {
    try {
      await copyFromEnvelope(deps, id, auth.workspaceId, source)
    } catch (err) {
      await deleteTemplate(deps, await getRow(deps.db, id))
      throw err
    }
  }
  return id
}

async function getRow(db: Db, id: string): Promise<TemplateRow> {
  const [row] = await db.select().from(templates).where(eq(templates.id, id)).limit(1)
  return row!
}

/**
 * Copy documents (blobs duplicated under templates/<id>/), recipients as roles ('Signer 1', 'CC 1', ...: the
 * people are not part of a template) and their fields (values never copied) from an envelope in any state.
 */
async function copyFromEnvelope(deps: Deps, templateId: string, workspaceId: string, source: EnvelopeRow): Promise<void> {
  const agg = await loadAggregate(deps.db, source.id)
  const docIds = new Map<string, string>()
  const stored: string[] = []
  try {
    const docs: (typeof templateDocuments.$inferInsert)[] = []
    for (const d of agg.documents) {
      const { bytes } = await readFileById(deps, deps.db, d.fileId)
      const docId = newId('tdc')
      const file = await storeFile(deps, deps.db, {
        workspaceId,
        storageKey: storageKeys.templateDocument(templateId, docId),
        bytes,
        contentType: 'application/pdf',
      })
      stored.push(file.id)
      docIds.set(d.id, docId)
      docs.push({
        id: docId,
        templateId,
        position: d.position,
        filename: d.filename,
        fileId: file.id,
        sha256: file.sha256,
        pageCount: d.pageCount,
        pages: d.pages,
        createdAt: deps.clock(),
      })
    }
    await runInTx(deps.db, async (tx) => {
      if (docs.length) await tx.insert(templateDocuments).values(docs)
      const roleIds = new Map<string, string>()
      const counters = { signer: 0, cc: 0 }
      const now = deps.clock()
      for (const [i, r] of agg.recipients.entries()) {
        const roleId = newId('trl')
        roleIds.set(r.id, roleId)
        counters[r.role] += 1
        await tx.insert(templateRoles).values({
          id: roleId,
          templateId,
          name: `${r.role === 'signer' ? 'Signer' : 'CC'} ${counters[r.role]}`,
          role: r.role,
          routingOrder: r.routingOrder,
          position: i,
          colorIndex: r.colorIndex,
          createdAt: now,
          updatedAt: now,
        })
      }
      for (const f of agg.fields) {
        const roleId = roleIds.get(f.recipientId)
        const documentId = docIds.get(f.documentId)
        if (!roleId || !documentId) continue
        await tx.insert(templateFields).values({
          id: newId('tfl'),
          templateId,
          documentId,
          roleId,
          kind: f.kind,
          page: f.page,
          x: f.x,
          y: f.y,
          w: f.w,
          h: f.h,
          required: f.required,
          label: f.label,
          fontSize: f.fontSize,
        })
      }
    })
  } catch (err) {
    await deleteFiles(deps, deps.db, stored)
    throw err
  }
}

export async function updateTemplate(deps: Deps, tpl: TemplateRow, input: z.output<typeof updateTemplateRequestSchema>): Promise<void> {
  const patch: Partial<typeof templates.$inferInsert> = { updatedAt: deps.clock() }
  if (input.title !== undefined) patch.title = input.title
  if (input.subject !== undefined) patch.subject = input.subject
  if (input.message !== undefined) patch.message = input.message
  if (input.expiryDays !== undefined) patch.expiryDays = input.expiryDays
  await deps.db.update(templates).set(patch).where(eq(templates.id, tpl.id))
}

/** Delete a template with its roles, fields, documents and their blobs. Envelopes created from it are untouched. */
export async function deleteTemplate(deps: Deps, tpl: TemplateRow): Promise<void> {
  const fileIds = await runInTx(deps.db, (tx) => deleteTemplateInTx(tx, tpl.id))
  await deleteFiles(deps, deps.db, fileIds)
}

/** The template deletion inside the caller's transaction (task #217); returns the stored files to delete after commit. */
export async function deleteTemplateInTx(tx: Tx, templateId: string): Promise<string[]> {
  const docs = await tx.select({ fileId: templateDocuments.fileId }).from(templateDocuments).where(eq(templateDocuments.templateId, templateId))
  // Children cascade; delete explicitly too in case a connection lacks foreign_keys (same as envelopes).
  await tx.delete(templateFields).where(eq(templateFields.templateId, templateId))
  await tx.delete(templateRoles).where(eq(templateRoles.templateId, templateId))
  await tx.delete(templateDocuments).where(eq(templateDocuments.templateId, templateId))
  await tx.delete(templates).where(eq(templates.id, templateId))
  return docs.map((d) => d.fileId)
}

/** Color for a new role: the requested slot if free, else the first unused one (decision design:recipient-colors). */
export function pickColor(requested: number | undefined, used: number[]): number {
  return requested !== undefined && !used.includes(requested) ? requested : nextColorIndex(used)
}
