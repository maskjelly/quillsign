import type { FieldKind, Id, IsoDateTime, RecipientRole } from './common'
import type { DocumentInfo } from './envelopes'

// ---- personal templates with roles (docs/ARCHITECTURE.md §10.10, §11; task #23) ----
// A template is a reusable draft: documents + role placeholders ("Client", "Landlord") + fields per role.
// Personal templates belong to their creator inside a workspace (community); the shared library is ee.
// The plan's `templates` limit (free 3, others unlimited) is checked when a template is created.

export interface TemplateRole {
  id: Id
  name: string                         // placeholder label shown to the sender, e.g. 'Client'
  role: RecipientRole
  routingOrder: number
  colorIndex: number                   // 0..7, stable; same palette as recipients
}
export interface TemplateField {
  id: Id; roleId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number      // display-space points, page 0-based
  required: boolean; label: string | null; fontSize: number | null
}
export interface TemplateSummary {
  id: Id; title: string
  createdAt: IsoDateTime; updatedAt: IsoDateTime
  documentCount: number; pageCount: number
  roles: TemplateRole[]
}
export interface Template extends TemplateSummary {
  subject: string | null; message: string | null
  expiryDays: number | null            // null = the instance default at envelope creation
  documents: DocumentInfo[]            // template documents (same shape as envelope documents)
  fields: TemplateField[]
}
export interface CreateTemplateRequest {
  title: string; subject?: string | null; message?: string | null; expiryDays?: number | null
  /** Copy documents, recipients (as roles 'Signer 1', 'Signer 2', 'CC 1'...) and fields from an envelope you can read. */
  fromEnvelopeId?: Id
}
export interface UpdateTemplateRequest { title?: string; subject?: string | null; message?: string | null; expiryDays?: number | null }
export interface TemplateRoleInput {
  id?: Id; name: string; role: RecipientRole; routingOrder: number
  colorIndex?: number                  // optional; server assigns on create, keeps on update
}
export interface PutTemplateRolesRequest { roles: TemplateRoleInput[] }   // names unique (case-insensitive)
export interface TemplateFieldInput {
  id?: Id; roleId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number
  required?: boolean; label?: string | null; fontSize?: number | null
}
export interface PutTemplateFieldsRequest { fields: TemplateFieldInput[] }
/** One real person per template role. */
export interface TemplateRoleAssignment {
  roleId: Id; name: string; email: string
  accessCode?: string | null           // optional access code for this recipient (4..32 chars)
}
export interface CreateEnvelopeFromTemplateRequest {
  recipients: TemplateRoleAssignment[] // exactly one per template role
  title?: string; subject?: string | null; message?: string | null; expiryDays?: number   // default: the template's
  send?: boolean                       // true = send right away (same checks as POST /api/envelopes/:id/send)
}
