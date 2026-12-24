import type { DocumentInfo, Template, TemplateField, TemplateRole, TemplateSummary } from '@quillsign/core'
import type { TemplateAggregate, TemplateDocumentRow, TemplateFieldRow, TemplateRoleRow, TemplateRow } from './load'

// DB rows -> API contract types (docs/ARCHITECTURE.md §11 templates). Never exposes storage keys or file ids.

export function toTemplateDocument(d: TemplateDocumentRow): DocumentInfo {
  return {
    id: d.id,
    filename: d.filename,
    position: d.position,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    pageCount: d.pageCount,
    pages: d.pages,
    createdAt: d.createdAt.toISOString(),
  }
}

export function toTemplateRole(r: TemplateRoleRow): TemplateRole {
  return { id: r.id, name: r.name, role: r.role, routingOrder: r.routingOrder, colorIndex: r.colorIndex }
}

export function toTemplateField(f: TemplateFieldRow): TemplateField {
  return {
    id: f.id,
    roleId: f.roleId,
    documentId: f.documentId,
    kind: f.kind,
    page: f.page,
    x: f.x,
    y: f.y,
    w: f.w,
    h: f.h,
    required: f.required,
    label: f.label,
    fontSize: f.fontSize,
  }
}

export function toTemplateSummary(input: { template: TemplateRow; roles: TemplateRoleRow[]; documentCount: number; pageCount: number }): TemplateSummary {
  const t = input.template
  return {
    id: t.id,
    title: t.title,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    documentCount: input.documentCount,
    pageCount: input.pageCount,
    roles: input.roles.map(toTemplateRole),
  }
}

export function toTemplate(agg: TemplateAggregate): Template {
  return {
    ...toTemplateSummary({
      template: agg.template,
      roles: agg.roles,
      documentCount: agg.documents.length,
      pageCount: agg.documents.reduce((n, d) => n + d.pageCount, 0),
    }),
    subject: agg.template.subject,
    message: agg.template.message,
    expiryDays: agg.template.expiryDays,
    documents: agg.documents.map(toTemplateDocument),
    fields: agg.fields.map(toTemplateField),
  }
}
