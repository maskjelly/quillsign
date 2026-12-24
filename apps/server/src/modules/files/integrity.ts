import { and, eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { recordOrgEvent } from '../../platform/org-audit'
import { auditEvents } from '../audit/schema'
import { recordEvent, runInTx, type Actor, type RequestMeta } from '../audit/service'
import { FileIntegrityError, readFileById, type ReadFileOptions } from './service'

// Integrity reporting for served evidence (task #195, security #84). readFileById already refuses bytes that do
// not match their recorded SHA-256 and logs the alert; this adds the durable trace: one document.integrity_failed
// event on the envelope's audit trail (per file and tampered digest, so retries do not flood the trail) and an
// org audit event (outcome failure) for the workspace's security log / SIEM. Reporting never masks the error.

export type IntegrityFileKind = 'original' | 'completed' | 'certificate' | 'template'

export interface IntegrityContext {
  workspaceId: string
  /** null for files outside an envelope (template documents): org event and log only. */
  envelopeId: string | null
  file: IntegrityFileKind
  documentId?: string | null
  filename?: string | null
  /** How the bytes were about to leave the server. */
  channel: 'sender_download' | 'sender_preview' | 'signer_download' | 'email_attachment' | 'template_download'
  /** Who asked for the bytes (SYSTEM_ACTOR for mail). */
  actor: Actor
  meta: RequestMeta
}

/** Record an integrity failure on the envelope trail and the org audit log. Best effort: never throws. */
export async function reportIntegrityFailure(deps: Deps, err: FileIntegrityError, ctx: IntegrityContext): Promise<void> {
  const data = {
    file: ctx.file,
    channel: ctx.channel,
    fileId: err.fileId,
    ...(ctx.documentId ? { documentId: ctx.documentId } : {}),
    ...(ctx.filename ? { filename: ctx.filename } : {}),
    expectedSha256: err.expectedSha256,
    actualSha256: err.actualSha256,
  }
  if (ctx.envelopeId) {
    const envelopeId = ctx.envelopeId
    try {
      await runInTx(deps.db, async (tx) => {
        const prior = await tx
          .select({ data: auditEvents.data })
          .from(auditEvents)
          .where(and(eq(auditEvents.envelopeId, envelopeId), eq(auditEvents.type, 'document.integrity_failed')))
        const seen = prior.some((p) => p.data.fileId === err.fileId && p.data.actualSha256 === err.actualSha256)
        if (!seen) await recordEvent(deps, tx, { envelopeId, type: 'document.integrity_failed', actor: ctx.actor, meta: ctx.meta, data })
      })
    } catch (auditErr) {
      deps.log.error('integrity failure not recorded on the audit trail', { envelopeId, fileId: err.fileId, err: auditErr })
    }
  }
  await recordOrgEvent(deps, {
    workspaceId: ctx.workspaceId,
    type: 'file.integrity_failed',
    actor: { type: 'system', label: 'Quillsign' },
    target: ctx.envelopeId ? { type: 'envelope', id: ctx.envelopeId } : { type: 'file', id: err.fileId },
    outcome: 'failure',
    data: { ...data, requestedBy: ctx.actor.label },
    ip: ctx.meta.ip,
    userAgent: ctx.meta.userAgent,
  })
}

/**
 * readFileById for bytes about to be served (downloads, previews, mail attachments): on an integrity failure
 * it records the evidence (reportIntegrityFailure) and rethrows, so the route answers 500 integrity_failed.
 */
export async function readVerifiedForServing(deps: Deps, fileId: string, opts: ReadFileOptions, ctx: IntegrityContext) {
  try {
    return await readFileById(deps, deps.db, fileId, opts)
  } catch (err) {
    if (err instanceof FileIntegrityError) await reportIntegrityFailure(deps, err, ctx)
    throw err
  }
}
