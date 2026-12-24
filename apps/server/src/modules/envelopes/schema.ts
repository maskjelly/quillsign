import type { EnvelopeStatus, FieldKind, PageInfo, RecipientRole, RecipientStatus } from '@quillsign/core'
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { bool, createdAt, id, json, ts, updatedAt } from '../../db/columns'
import { users } from '../auth/schema'
import { files } from '../files/schema'
import { signatures } from '../signing/schema'
import { workspaces } from '../workspaces/schema'

// Owner: envelopes module (task #5). docs/ARCHITECTURE.md §3.2.

export const envelopes = sqliteTable(
  'envelopes',
  {
    id: id(), // env_…
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id),
    createdBy: text('created_by').notNull().references(() => users.id),
    title: text('title').notNull(),
    subject: text('subject'),
    message: text('message'),
    status: text('status').$type<EnvelopeStatus>().notNull(),
    expiryDays: integer('expiry_days').notNull().default(30),
    sentAt: ts('sent_at'),
    completedAt: ts('completed_at'),
    voidedAt: ts('voided_at'),
    declinedAt: ts('declined_at'),
    expiredAt: ts('expired_at'),
    expiresAt: ts('expires_at'),
    voidReason: text('void_reason'),
    completedFileId: text('completed_file_id').references(() => files.id),
    certificateFileId: text('certificate_file_id').references(() => files.id),
    completedSha256: text('completed_sha256'),
    completionAttempts: integer('completion_attempts').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('envelopes_workspace_status_updated_idx').on(t.workspaceId, t.status, t.updatedAt),
    index('envelopes_created_by_idx').on(t.createdBy),
  ],
)

export const documents = sqliteTable(
  'documents',
  {
    id: id(), // doc_…
    envelopeId: text('envelope_id').notNull().references(() => envelopes.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    filename: text('filename').notNull(),
    fileId: text('file_id').notNull().references(() => files.id),
    sha256: text('sha256').notNull(),
    pageCount: integer('page_count').notNull(),
    pages: json<PageInfo[]>('pages').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('documents_envelope_idx').on(t.envelopeId, t.position)],
)

export const recipients = sqliteTable(
  'recipients',
  {
    id: id(), // rcp_…
    envelopeId: text('envelope_id').notNull().references(() => envelopes.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    email: text('email').notNull(), // lowercased
    role: text('role').$type<RecipientRole>().notNull(),
    routingOrder: integer('routing_order').notNull().default(1),
    colorIndex: integer('color_index').notNull(), // 0..7, stable (decision design:recipient-colors)
    status: text('status').$type<RecipientStatus>().notNull(),
    accessCodeHash: text('access_code_hash'),
    accessCodeFailures: integer('access_code_failures').notNull().default(0),
    invitedAt: ts('invited_at'),
    viewedAt: ts('viewed_at'),
    signedAt: ts('signed_at'),
    declinedAt: ts('declined_at'),
    declineReason: text('decline_reason'),
    signIp: text('sign_ip'),
    signUserAgent: text('sign_user_agent'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('recipients_envelope_order_idx').on(t.envelopeId, t.routingOrder)],
)

export const fields = sqliteTable(
  'fields',
  {
    id: id(), // fld_…
    envelopeId: text('envelope_id').notNull().references(() => envelopes.id, { onDelete: 'cascade' }),
    documentId: text('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    recipientId: text('recipient_id').notNull().references(() => recipients.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<FieldKind>().notNull(),
    page: integer('page').notNull(), // 0-based
    x: real('x').notNull(), // display-space points (§6.1)
    y: real('y').notNull(),
    w: real('w').notNull(),
    h: real('h').notNull(),
    required: bool('required').notNull().default(true),
    label: text('label'),
    fontSize: real('font_size'),
    value: text('value'),
    signatureId: text('signature_id').references(() => signatures.id),
    filledAt: ts('filled_at'),
  },
  (t) => [index('fields_envelope_idx').on(t.envelopeId), index('fields_recipient_idx').on(t.recipientId)],
)
