import { newId, type ValidationIssue } from '@quillsign/core'
import type { putTemplateFieldsRequestSchema, putTemplateRolesRequestSchema } from '@quillsign/core/api/schemas'
import { isFieldInPage } from '@quillsign/core/envelope'
import { eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import type { Deps } from '../../platform/context'
import { validationFailed } from '../../platform/errors'
import { runInTx } from '../audit/service'
import { loadTemplateDocuments, loadTemplateRoles, type TemplateRow } from './load'
import { pickColor, touchTemplate } from './service'
import { templateFields, templateRoles } from './schema'

// PUT /api/templates/:id/roles and /fields: full replace with the same id semantics as envelope recipients and
// fields (items with id update, without id create, missing ones are deleted; removing a role removes its fields).

export async function putTemplateRoles(deps: Deps, tpl: TemplateRow, input: z.output<typeof putTemplateRolesRequestSchema>): Promise<void> {
  await runInTx(deps.db, async (tx) => {
    const existing = await loadTemplateRoles(tx, tpl.id)
    const byId = new Map(existing.map((r) => [r.id, r]))
    const unknown = input.roles.flatMap((r, i) => (r.id && !byId.has(r.id) ? [{ path: `roles.${i}.id`, message: 'Unknown role id.' }] : []))
    if (unknown.length) throw validationFailed(unknown)

    const keep = new Set(input.roles.flatMap((r) => (r.id ? [r.id] : [])))
    const removed = existing.filter((r) => !keep.has(r.id)).map((r) => r.id)
    if (removed.length) {
      await tx.delete(templateFields).where(inArray(templateFields.roleId, removed))
      await tx.delete(templateRoles).where(inArray(templateRoles.id, removed))
    }
    const used = existing.filter((r) => keep.has(r.id)).map((r) => r.colorIndex)
    const now = deps.clock()
    for (const [i, r] of input.roles.entries()) {
      const values = { name: r.name, role: r.role, routingOrder: r.routingOrder, position: i, updatedAt: now }
      if (r.id) {
        await tx.update(templateRoles).set(values).where(eq(templateRoles.id, r.id))
        if (byId.get(r.id)!.role === 'signer' && r.role === 'cc') await tx.delete(templateFields).where(eq(templateFields.roleId, r.id))
      } else {
        const colorIndex = pickColor(r.colorIndex, used)
        used.push(colorIndex)
        await tx.insert(templateRoles).values({ id: newId('trl'), templateId: tpl.id, colorIndex, createdAt: now, ...values })
      }
    }
    await touchTemplate(deps, tx, tpl.id)
  })
}

export async function putTemplateFields(deps: Deps, tpl: TemplateRow, input: z.output<typeof putTemplateFieldsRequestSchema>): Promise<void> {
  await runInTx(deps.db, async (tx) => {
    const [docs, roles, existing] = await Promise.all([
      loadTemplateDocuments(tx, tpl.id),
      loadTemplateRoles(tx, tpl.id),
      tx.select({ id: templateFields.id }).from(templateFields).where(eq(templateFields.templateId, tpl.id)),
    ])
    const docById = new Map(docs.map((d) => [d.id, d]))
    const signerRoleIds = new Set(roles.filter((r) => r.role === 'signer').map((r) => r.id))
    const existingIds = new Set(existing.map((f) => f.id))

    const issues: ValidationIssue[] = []
    for (const [i, f] of input.fields.entries()) {
      const at = (k: string) => `fields.${i}.${k}`
      if (f.id && !existingIds.has(f.id)) issues.push({ path: at('id'), message: 'Unknown field id.' })
      if (!signerRoleIds.has(f.roleId)) issues.push({ path: at('roleId'), message: 'Fields can only be assigned to signer roles of this template.' })
      const doc = docById.get(f.documentId)
      if (!doc) issues.push({ path: at('documentId'), message: 'Unknown document.' })
      else if (f.page >= doc.pageCount) issues.push({ path: at('page'), message: `The document has ${doc.pageCount} page(s).` })
      else if (!isFieldInPage(f, doc.pages[f.page]!)) issues.push({ path: at('x'), message: 'The field must lie inside the page.' })
    }
    if (issues.length) throw validationFailed(issues)

    const keep = new Set(input.fields.flatMap((f) => (f.id ? [f.id] : [])))
    const removed = [...existingIds].filter((id) => !keep.has(id))
    if (removed.length) await tx.delete(templateFields).where(inArray(templateFields.id, removed))

    for (const f of input.fields) {
      const values = {
        roleId: f.roleId,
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
      if (f.id) await tx.update(templateFields).set(values).where(eq(templateFields.id, f.id))
      else await tx.insert(templateFields).values({ id: newId('tfl'), templateId: tpl.id, ...values })
    }
    await touchTemplate(deps, tx, tpl.id)
  })
}
