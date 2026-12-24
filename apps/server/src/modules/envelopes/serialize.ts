import type { DocumentInfo, Envelope, EnvelopeSummary, Field, Recipient } from '@quillsign/core'
import type { Deps } from '../../platform/context'
import { completionProblemFor } from '../completion/status'
import { readFileById } from '../files/service'
import type { DocumentRow, EnvelopeAggregate, EnvelopeRow, FieldRow, RecipientRow, SignatureRow } from './load'
import { currentRoutingOrder, type RoutingRecipient } from '@quillsign/core/envelope'

// DB rows -> API contract types (docs/ARCHITECTURE.md §11). Never leaks hashes of secrets or storage keys.

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)

export function toDocumentInfo(d: DocumentRow): DocumentInfo {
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

export function toRecipient(r: RecipientRow): Recipient {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    role: r.role,
    routingOrder: r.routingOrder,
    status: r.status,
    colorIndex: r.colorIndex,
    hasAccessCode: r.accessCodeHash !== null,
    accessCodeLocked: r.accessCodeFailures >= ACCESS_CODE_MAX_FAILURES,
    invitedAt: iso(r.invitedAt),
    viewedAt: iso(r.viewedAt),
    signedAt: iso(r.signedAt),
    declinedAt: iso(r.declinedAt),
    declineReason: r.declineReason,
    delivery: r.delivery,
  }
}

export const ACCESS_CODE_MAX_FAILURES = 5

export function toField(f: FieldRow): Field {
  return {
    id: f.id,
    recipientId: f.recipientId,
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
    value: f.value,
    signatureId: f.signatureId,
  }
}

/** A signer invited in the current routing step who has not finished (§4.2). */
export function isRecipientsTurn(r: RoutingRecipient, all: readonly RoutingRecipient[]): boolean {
  return r.role === 'signer' && (r.status === 'sent' || r.status === 'viewed') && r.routingOrder === currentRoutingOrder(all)
}

/** Is it the viewer's turn to sign this (sent) envelope? Matches by the viewer's email. */
export function actionRequiredFor(envelope: EnvelopeRow, recipients: RecipientRow[], viewerEmail: string | null): boolean {
  if (envelope.status !== 'sent' || !viewerEmail) return false
  const email = viewerEmail.toLowerCase()
  return recipients.some((r) => r.email === email && isRecipientsTurn(r, recipients))
}

export function toSummary(
  envelope: EnvelopeRow,
  sender: { id: string; name: string; email: string },
  recipients: RecipientRow[],
  viewerEmail: string | null,
): EnvelopeSummary {
  return {
    id: envelope.id,
    title: envelope.title,
    status: envelope.status,
    createdAt: envelope.createdAt.toISOString(),
    updatedAt: envelope.updatedAt.toISOString(),
    sentAt: iso(envelope.sentAt),
    completedAt: iso(envelope.completedAt),
    expiresAt: iso(envelope.expiresAt),
    sender: { id: sender.id, name: sender.name, email: sender.email },
    recipients: recipients.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      status: r.status,
      routingOrder: r.routingOrder,
      colorIndex: r.colorIndex,
    })),
    actionRequired: actionRequiredFor(envelope, recipients, viewerEmail),
  }
}

export async function signatureDataUrls(deps: Pick<Deps, 'storage' | 'db' | 'log'>, sigs: SignatureRow[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  await Promise.all(
    sigs.map(async (s) => {
      try {
        const { bytes } = await readFileById(deps, deps.db, s.fileId)
        out.set(s.id, `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`)
      } catch {
        // missing blob: leave the image out rather than failing the whole envelope
      }
    }),
  )
  return out
}

export async function toEnvelope(deps: Pick<Deps, 'storage' | 'db' | 'clock' | 'log'>, agg: EnvelopeAggregate, viewerEmail: string | null): Promise<Envelope> {
  const { envelope } = agg
  const images = await signatureDataUrls(deps, agg.signatures)
  return {
    ...toSummary(envelope, agg.sender, agg.recipients, viewerEmail),
    subject: envelope.subject,
    message: envelope.message,
    expiryDays: envelope.expiryDays,
    voidedAt: iso(envelope.voidedAt),
    voidReason: envelope.voidReason,
    declinedAt: iso(envelope.declinedAt),
    expiredAt: iso(envelope.expiredAt),
    documents: agg.documents.map(toDocumentInfo),
    recipients: agg.recipients.map(toRecipient),
    fields: agg.fields.map(toField),
    completedSha256: envelope.completedSha256,
    signatures: agg.signatures
      .filter((s) => images.has(s.id))
      .map((s) => ({ id: s.id, recipientId: s.recipientId, kind: s.kind, imageDataUrl: images.get(s.id)! })),
    completionProblem: await completionProblemFor(deps.db, envelope, deps.clock()),
  }
}
