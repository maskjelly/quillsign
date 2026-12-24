import type { FieldKind, PageInfo, RecipientRole } from '@quillsign/core'
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { bool, createdAt, id, json, updatedAt } from '../../db/columns'
import { users } from '../auth/schema'
import { files } from '../files/schema'
import { workspaces } from '../workspaces/schema'

// Owner: templates module (task #23, backend-templates). Personal templates with roles: a reusable draft
// (documents + role placeholders + fields per role) owned by its creator inside a workspace.
// Children cascade from the template; template documents own their own file rows (blobs copied, never shared
// with envelopes, so deleting a template never touches an envelope's documents and vice versa).

export const templates = sqliteTable(
  'templates',
  {
    id: id(), // tpl_…
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id),
    createdBy: text('created_by').notNull().references(() => users.id),
    title: text('title').notNull(),
    subject: text('subject'),
    message: text('message'),
    expiryDays: integer('expiry_days'), // null = instance default when an envelope is created
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('templates_workspace_owner_updated_idx').on(t.workspaceId, t.createdBy, t.updatedAt)],
)

export const templateDocuments = sqliteTable(
  'template_documents',
  {
    id: id(), // tdc_…
    templateId: text('template_id').notNull().references(() => templates.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    filename: text('filename').notNull(),
    fileId: text('file_id').notNull().references(() => files.id),
    sha256: text('sha256').notNull(),
    pageCount: integer('page_count').notNull(),
    pages: json<PageInfo[]>('pages').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('template_documents_template_idx').on(t.templateId, t.position)],
)

export const templateRoles = sqliteTable(
  'template_roles',
  {
    id: id(), // trl_…
    templateId: text('template_id').notNull().references(() => templates.id, { onDelete: 'cascade' }),
    name: text('name').notNull(), // placeholder label, e.g. 'Client'
    role: text('role').$type<RecipientRole>().notNull(),
    routingOrder: integer('routing_order').notNull().default(1),
    position: integer('position').notNull().default(0),
    colorIndex: integer('color_index').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('template_roles_template_idx').on(t.templateId, t.position)],
)

export const templateFields = sqliteTable(
  'template_fields',
  {
    id: id(), // tfl_…
    templateId: text('template_id').notNull().references(() => templates.id, { onDelete: 'cascade' }),
    documentId: text('document_id').notNull().references(() => templateDocuments.id, { onDelete: 'cascade' }),
    roleId: text('role_id').notNull().references(() => templateRoles.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<FieldKind>().notNull(),
    page: integer('page').notNull(), // 0-based
    x: real('x').notNull(), // display-space points (§6.1)
    y: real('y').notNull(),
    w: real('w').notNull(),
    h: real('h').notNull(),
    required: bool('required').notNull().default(true),
    label: text('label'),
    fontSize: real('font_size'),
  },
  (t) => [index('template_fields_template_idx').on(t.templateId), index('template_fields_role_idx').on(t.roleId)],
)
