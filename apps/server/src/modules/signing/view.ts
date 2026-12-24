import type { SignerEmbedding, SignerField, SignerState, SignerView } from '@quillsign/core'
import { CONSENT_DISCLOSURE, renderDisclosure } from '@quillsign/core/consent'
import { formatDateSigned } from '@quillsign/core/envelope'
import { desc, eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { loadAggregate } from '../envelopes/load'
import { filesPurgedAt } from '../retention/service'
import { ACCESS_CODE_MAX_FAILURES, iso, isRecipientsTurn, signatureDataUrls, toDocumentInfo } from '../envelopes/serialize'
import type { SignerContext } from './resolve'
import { consents } from './schema'

// SignerView (docs/ARCHITECTURE.md §10.5, §11): what the signer page needs, scoped to one recipient.
// Never includes other recipients' emails, access-code data or anything about other envelopes.

export async function consentFor(db: Db | Tx, recipientId: string) {
  const [row] = await db.select().from(consents).where(eq(consents.recipientId, recipientId)).orderBy(desc(consents.createdAt)).limit(1)
  return row ?? null
}

function stateFor(ctx: SignerContext, consented: boolean): SignerState {
  const { envelope, recipient } = ctx
  switch (envelope.status) {
    case 'completed':
      // A completed envelope still holds the signed values and marks: challenge first (#78).
      if (!ctx.accessCodePassed) return 'access_code_required'
      if (!ctx.unlocked) return 'verification_required'
      return 'envelope_completed'
    case 'declined':
      return 'envelope_declined'
    case 'voided':
      return 'envelope_voided'
    case 'expired':
      return 'envelope_expired'
  }
  if (!ctx.accessCodePassed) return 'access_code_required'
  if (!ctx.unlocked) return 'verification_required'
  if (recipient.status === 'signed') return 'signed'
  if (recipient.status === 'declined') return 'declined'
  if (!isRecipientsTurn(recipient, ctx.recipients)) return 'not_your_turn'
  if (!consented) return 'consent_required'
  return 'ready'
}

export async function buildSignerView(deps: Deps, ctx: SignerContext): Promise<SignerView> {
  const consent = await consentFor(deps.db, ctx.recipient.id)
  const state = stateFor(ctx, consent !== null)
  const agg = await loadAggregate(deps.db, ctx.envelope)
  const { envelope, sender } = agg
  const me = ctx.recipient
  const showDocuments = ctx.unlocked && (ctx.scope === 'sign' || ctx.scope === 'download')

  let fields: SignerField[] = []
  if (showDocuments) {
    const signedSigs = agg.signatures.filter((s) => agg.recipients.some((r) => r.id === s.recipientId && r.status === 'signed'))
    const images = await signatureDataUrls(deps, signedSigs)
    const names = new Map(agg.recipients.map((r) => [r.id, r.name]))
    const signedIds = new Set(agg.recipients.filter((r) => r.status === 'signed').map((r) => r.id))
    const today = formatDateSigned(deps.clock())
    fields = agg.fields.map((f) => {
      const mine = f.recipientId === me.id
      const filled = signedIds.has(f.recipientId)
      // Suggestions for the signer's own open fields: name/email/date from the invitation, and text/checkbox values
      // the sender stored before sending (bulk-send CSV or template prefill, task #131). The signer can change them.
      const prefill = mine && !filled ? (f.kind === 'name' ? me.name : f.kind === 'email' ? me.email : f.kind === 'date_signed' ? today
        : (f.kind === 'text' || f.kind === 'checkbox') && f.value ? f.value : null) : null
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
        mine,
        recipientName: names.get(f.recipientId) ?? '',
        prefill,
        value: filled && f.kind !== 'signature' && f.kind !== 'initials' ? f.value : null,
        imageDataUrl: filled && f.signatureId ? (images.get(f.signatureId) ?? null) : null,
      }
    })
  }

  // Retention (#100, #162): once the files are purged nothing is downloadable; say so instead of offering dead links.
  const finished = envelope.status === 'completed' || envelope.status === 'declined' || envelope.status === 'voided' || envelope.status === 'expired'
  const purgedAt = finished ? await filesPurgedAt(deps.db, envelope.id) : null
  const downloadable = ctx.scope === 'download' && ctx.unlocked && !purgedAt
  return {
    state,
    envelope: { id: envelope.id, title: envelope.title, message: envelope.message, status: envelope.status, expiresAt: iso(envelope.expiresAt) },
    sender: { name: sender.name, email: sender.email },
    recipient: { id: me.id, name: me.name, email: me.email, role: me.role, status: me.status, consentedAt: iso(consent?.createdAt) },
    documents: showDocuments ? agg.documents.map(toDocumentInfo) : [],
    fields,
    disclosure: { ...CONSENT_DISCLOSURE, bodyMarkdown: renderDisclosure(CONSENT_DISCLOSURE, { senderName: sender.name, senderEmail: sender.email }) },
    downloads: { completed: downloadable && !!envelope.completedFileId, certificate: downloadable && !!envelope.certificateFileId },
    branding: await deps.hooks.branding(envelope.workspaceId).catch(() => null),
    accessCodeAttemptsLeft: me.accessCodeHash ? Math.max(0, ACCESS_CODE_MAX_FAILURES - me.accessCodeFailures) : null,
    verification: ctx.verification,
    filesPurgedAt: iso(purgedAt),
    ...(ctx.embedded ? { embedded: await embeddingFor(deps, ctx) } : {}),
  }
}

/** Embedded mode (ee): the page hides app chrome and posts EmbeddedSignerMessage to these origins only. */
async function embeddingFor(deps: Deps, ctx: SignerContext): Promise<SignerEmbedding> {
  const origins = deps.hooks.embeddedFrameOrigins
    ? await deps.hooks.embeddedFrameOrigins({ tokenId: ctx.tokenId, workspaceId: ctx.envelope.workspaceId }).catch(() => [])
    : []
  return { protocol: 1, messageOrigins: origins }
}
