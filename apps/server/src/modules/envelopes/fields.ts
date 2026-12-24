import { newId, type ValidationIssue } from '@quillsign/core'
import { eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import type { Deps } from '../../platform/context'
import { validationFailed } from '../../platform/errors'
import { runInTx } from '../audit/service'
import { loadDocuments, loadRecipients, type EnvelopeRow } from './load'
import type { putFieldsRequestSchema } from '@quillsign/core/api/schemas'
import { isFieldInPage } from '@quillsign/core/envelope'
import { claimDraft } from './draft-guard'
import { assertDraft } from './service'
import { fields } from './schema'

// PUT /api/envelopes/:id/fields (docs/ARCHITECTURE.md §10.4): full replace with id semantics. Every field must
// belong to a signer and a document of this envelope, on an existing page, inside the page box.

export async function putFields(deps: Deps, env: EnvelopeRow, input: z.output<typeof putFieldsRequestSchema>): Promise<void> {
  assertDraft(env)
  await runInTx(deps.db, async (tx) => {
    await claimDraft(deps, tx, env.id)
    const [docs, recips, existing] = await Promise.all([
      loadDocuments(tx, env.id),
      loadRecipients(tx, env.id),
      tx.select({ id: fields.id }).from(fields).where(eq(fields.envelopeId, env.id)),
    ])
    const docById = new Map(docs.map((d) => [d.id, d]))
    const signerIds = new Set(recips.filter((r) => r.role === 'signer').map((r) => r.id))
    const existingIds = new Set(existing.map((f) => f.id))

    const issues: ValidationIssue[] = []
    for (const [i, f] of input.fields.entries()) {
      const at = (k: string) => `fields.${i}.${k}`
      if (f.id && !existingIds.has(f.id)) issues.push({ path: at('id'), message: 'Unknown field id.' })
      if (!signerIds.has(f.recipientId)) issues.push({ path: at('recipientId'), message: 'Fields can only be assigned to signers of this envelope.' })
      const doc = docById.get(f.documentId)
      if (!doc) issues.push({ path: at('documentId'), message: 'Unknown document.' })
      else if (f.page >= doc.pageCount) issues.push({ path: at('page'), message: `The document has ${doc.pageCount} page(s).` })
      else if (!isFieldInPage(f, doc.pages[f.page]!)) issues.push({ path: at('x'), message: 'The field must lie inside the page.' })
    }
    if (issues.length) throw validationFailed(issues)

    const keep = new Set(input.fields.flatMap((f) => (f.id ? [f.id] : [])))
    const removed = [...existingIds].filter((id) => !keep.has(id))
    if (removed.length) await tx.delete(fields).where(inArray(fields.id, removed))

    for (const f of input.fields) {
      const values = {
        recipientId: f.recipientId,
        documentId: f.documentId,
        kind: f.kind,
        page: f.page,
        x: f.x,
        y: f.y,
        w: f.w,
        h: f.h,
        required: f.required ?? true,
        label: f.label ?? null,
        fontSize: f.fontSize ?? null,
      }
      if (f.id) await tx.update(fields).set(values).where(eq(fields.id, f.id))
      else await tx.insert(fields).values({ id: newId('fld'), envelopeId: env.id, ...values })
    }
  })
}
