import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import type { Context } from 'hono'
import type { AppEnv, Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { requireWorkspaceRole } from '../auth/middleware'
import { files } from '../files/schema'
import { templateDocuments, templateFields, templateRoles, templates } from './schema'

// Loading + authorization for personal templates. A template is visible only to its creator, and only while
// they are a member of its workspace; anything else is 404 (foreign ids are never confirmed).

export type TemplateRow = typeof templates.$inferSelect
export type TemplateDocumentRow = typeof templateDocuments.$inferSelect & { sizeBytes: number }
export type TemplateRoleRow = typeof templateRoles.$inferSelect
export type TemplateFieldRow = typeof templateFields.$inferSelect

export interface TemplateAggregate {
  template: TemplateRow
  documents: TemplateDocumentRow[]
  roles: TemplateRoleRow[]
  fields: TemplateFieldRow[]
}

const notFound = () => new AppError('not_found', 'Template not found.')

/** 'write' needs owner|admin|member in the template's workspace (a viewer gets 403, like envelopes). */
export async function loadTemplateFor(c: Context<AppEnv>, templateId: string, need: 'read' | 'write'): Promise<TemplateRow> {
  if (!templateId || templateId.length > 64) throw notFound()
  const [row] = await c.get('deps').db.select().from(templates).where(eq(templates.id, templateId)).limit(1)
  if (!row) throw notFound()
  let auth
  try {
    ;({ auth } = await requireWorkspaceRole(c, row.workspaceId, need))
  } catch (err) {
    if (err instanceof AppError && err.code === 'not_found') throw notFound()
    throw err
  }
  if (row.createdBy !== auth.userId) throw notFound()
  return row
}

export async function getTemplateRow(db: Db | Tx, templateId: string): Promise<TemplateRow> {
  const [row] = await db.select().from(templates).where(eq(templates.id, templateId)).limit(1)
  if (!row) throw notFound()
  return row
}

export async function loadTemplateDocuments(db: Db | Tx, templateId: string): Promise<TemplateDocumentRow[]> {
  const rows = await db
    .select({ doc: templateDocuments, sizeBytes: files.sizeBytes })
    .from(templateDocuments)
    .innerJoin(files, eq(files.id, templateDocuments.fileId))
    .where(eq(templateDocuments.templateId, templateId))
    .orderBy(asc(templateDocuments.position))
  return rows.map((r) => ({ ...r.doc, sizeBytes: r.sizeBytes }))
}

export async function loadTemplateRoles(db: Db | Tx, templateId: string): Promise<TemplateRoleRow[]> {
  return db
    .select()
    .from(templateRoles)
    .where(eq(templateRoles.templateId, templateId))
    .orderBy(asc(templateRoles.position), asc(templateRoles.createdAt), asc(templateRoles.id))
}

export async function loadTemplateAggregate(db: Db | Tx, templateOrId: string | TemplateRow): Promise<TemplateAggregate> {
  const template = typeof templateOrId === 'string' ? await getTemplateRow(db, templateOrId) : templateOrId
  const [docs, roles, fieldRows] = await Promise.all([
    loadTemplateDocuments(db, template.id),
    loadTemplateRoles(db, template.id),
    db
      .select()
      .from(templateFields)
      .where(eq(templateFields.templateId, template.id))
      .orderBy(asc(templateFields.documentId), asc(templateFields.page), asc(templateFields.y), asc(templateFields.x)),
  ])
  return { template, documents: docs, roles, fields: fieldRows }
}

/** Templates of a workspace (the plan's `templates` limit is per workspace; registered with entitlements). */
export async function countTemplates(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<number> {
  const [row] = await deps.db.select({ n: count() }).from(templates).where(eq(templates.workspaceId, workspaceId))
  return row?.n ?? 0
}

/** The caller's templates in a workspace, newest first, with roles and document counts (list view). */
export async function listTemplateRows(db: Db, workspaceId: string, userId: string) {
  const rows = await db
    .select()
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.createdBy, userId)))
    .orderBy(desc(templates.updatedAt), desc(templates.id))
  const ids = rows.map((r) => r.id)
  if (ids.length === 0) return []
  const [roles, docs] = await Promise.all([
    db
      .select()
      .from(templateRoles)
      .where(inArray(templateRoles.templateId, ids))
      .orderBy(asc(templateRoles.position), asc(templateRoles.createdAt), asc(templateRoles.id)),
    db
      .select({ templateId: templateDocuments.templateId, pageCount: templateDocuments.pageCount })
      .from(templateDocuments)
      .where(inArray(templateDocuments.templateId, ids)),
  ])
  return rows.map((template) => ({
    template,
    roles: roles.filter((r) => r.templateId === template.id),
    documentCount: docs.filter((d) => d.templateId === template.id).length,
    pageCount: docs.filter((d) => d.templateId === template.id).reduce((n, d) => n + d.pageCount, 0),
  }))
}
