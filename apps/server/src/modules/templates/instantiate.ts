import type { JsonValue, ValidationIssue } from '@quillsign/core'
import type { createEnvelopeFromTemplateRequestSchema } from '@quillsign/core/api/schemas'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import { invalidState, validationFailed } from '../../platform/errors'
import type { RequestMeta } from '../audit/service'
import { addDocument } from '../envelopes/documents'
import { putFields } from '../envelopes/fields'
import { getEnvelopeRow, loadRecipients } from '../envelopes/load'
import { putRecipients } from '../envelopes/recipients'
import { fields } from '../envelopes/schema'
import { createEnvelope, deleteEnvelope, sendEnvelope } from '../envelopes/service'
import { readFileById } from '../files/service'
import { loadTemplateAggregate, type TemplateAggregate, type TemplateRow } from './load'

// POST /api/templates/:id/envelopes: a new envelope from a template, with one real person per role.
// Built only from the envelopes module's own services (create -> documents -> recipients -> fields [-> send]),
// so every envelope rule (PDF checks, colours, access codes, field bounds, send checks, quota, audit) applies.
// All-or-nothing: if any step fails (including send when send=true) the half-built draft is deleted.

type Input = z.output<typeof createEnvelopeFromTemplateRequestSchema>

/** Server-side options (not part of the REST request); used by ee bulk send (task #60). */
export interface TemplateInstantiateOptions {
  /** Template field id -> initial value of a text or checkbox field, stored as the field value until the signer submits. */
  prefill?: Record<string, string>
  /** Extra envelope.created audit data, e.g. { bulkSendId, row }. */
  auditData?: Record<string, JsonValue>
  /** Role id -> access-code verifier (hashPassword format) used instead of a plaintext `accessCode`. */
  accessCodeHashes?: Record<string, string | null>
}

export async function createEnvelopeFromTemplate(
  deps: Deps,
  auth: AuthContext,
  meta: RequestMeta,
  tpl: TemplateRow,
  input: Input,
  opts: TemplateInstantiateOptions = {},
): Promise<string> {
  const agg = await loadTemplateAggregate(deps.db, tpl)
  if (agg.documents.length === 0) throw invalidState('This template has no documents yet.')
  if (agg.roles.length === 0) throw invalidState('This template has no roles yet.')

  // Exactly one person per role (duplicates are rejected by the request schema).
  const roleIds = new Set(agg.roles.map((r) => r.id))
  const issues: ValidationIssue[] = input.recipients.flatMap((r, i) =>
    roleIds.has(r.roleId) ? [] : [{ path: `recipients.${i}.roleId`, message: 'Unknown role.' }],
  )
  const byRole = new Map(input.recipients.map((r) => [r.roleId, r]))
  for (const role of agg.roles) {
    if (!byRole.has(role.id)) issues.push({ path: 'recipients', message: `Choose someone for the ${role.name} role.` })
  }
  if (issues.length) throw validationFailed(issues)

  const envelopeId = await createEnvelope(
    deps,
    { ...auth, workspaceId: tpl.workspaceId },
    meta,
    {
      title: input.title ?? tpl.title,
      subject: input.subject !== undefined ? input.subject : tpl.subject,
      message: input.message !== undefined ? input.message : tpl.message,
      expiryDays: input.expiryDays ?? tpl.expiryDays ?? undefined,
    },
    { ...opts.auditData, templateId: tpl.id, templateTitle: tpl.title },
  )
  try {
    const docIds = new Map<string, string>()
    for (const d of agg.documents) {
      const { bytes } = await readFileById(deps, deps.db, d.fileId)
      const file = new File([new Uint8Array(bytes)], d.filename, { type: 'application/pdf' })
      const doc = await addDocument(deps, await getEnvelopeRow(deps.db, envelopeId), file)
      docIds.set(d.id, doc.id)
    }

    const hashes = opts.accessCodeHashes
    await putRecipients(deps, await getEnvelopeRow(deps.db, envelopeId), {
      recipients: agg.roles.map((role) => {
        const person = byRole.get(role.id)!
        return {
          name: person.name,
          email: person.email,
          role: role.role,
          routingOrder: role.routingOrder,
          colorIndex: role.colorIndex,
          ...(person.accessCode !== undefined ? { accessCode: person.accessCode } : {}),
        }
      }),
    }, hashes ? { accessCodeHashes: agg.roles.map((role) => hashes[role.id]) } : {})
    // Recipients keep the PUT order, which is the role order.
    const recipients = await loadRecipients(deps.db, envelopeId)
    const recipientByRole = new Map(agg.roles.map((role, i) => [role.id, recipients[i]!.id]))

    await putFields(deps, await getEnvelopeRow(deps.db, envelopeId), {
      fields: agg.fields.map((f) => ({
        recipientId: recipientByRole.get(f.roleId)!,
        documentId: docIds.get(f.documentId)!,
        kind: f.kind,
        page: f.page,
        x: f.x,
        y: f.y,
        w: f.w,
        h: f.h,
        required: f.required,
        label: f.label,
        fontSize: f.fontSize,
      })),
    })

    if (opts.prefill && Object.keys(opts.prefill).length) await applyPrefill(deps, envelopeId, agg, recipientByRole, docIds, opts.prefill)
    if (input.send) await sendEnvelope(deps, auth, meta, await getEnvelopeRow(deps.db, envelopeId), {})
  } catch (err) {
    const env = await getEnvelopeRow(deps.db, envelopeId).catch(() => null)
    if (env?.status === 'draft') await deleteEnvelope(deps, env).catch((e) => deps.log.warn('template draft cleanup failed', { envelopeId, err: e }))
    throw err
  }
  return envelopeId
}

/** Set initial values on the envelope copies of prefilled template text/checkbox fields (matched by owner and geometry). */
async function applyPrefill(
  deps: Deps,
  envelopeId: string,
  agg: TemplateAggregate,
  recipientByRole: Map<string, string>,
  docIds: Map<string, string>,
  prefill: Record<string, string>,
): Promise<void> {
  const rows = await deps.db.select().from(fields).where(eq(fields.envelopeId, envelopeId))
  const used = new Set<string>()
  for (const tf of agg.fields) {
    const value = prefill[tf.id]
    if (value === undefined || (tf.kind !== 'text' && tf.kind !== 'checkbox')) continue
    const match = rows.find(
      (f) =>
        !used.has(f.id) &&
        f.recipientId === recipientByRole.get(tf.roleId) &&
        f.documentId === docIds.get(tf.documentId) &&
        f.kind === tf.kind &&
        f.page === tf.page &&
        f.x === tf.x &&
        f.y === tf.y &&
        f.w === tf.w &&
        f.h === tf.h,
    )
    if (!match) continue
    used.add(match.id)
    await deps.db.update(fields).set({ value }).where(and(eq(fields.id, match.id), eq(fields.envelopeId, envelopeId)))
  }
}
