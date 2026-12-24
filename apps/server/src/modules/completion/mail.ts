import { randomUUID } from 'node:crypto'
import type { Branding } from '@quillsign/core'
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Tx } from '../../platform/db'
import { NO_REQUEST, runInTx, SYSTEM_ACTOR } from '../audit/service'
import { derivedFilename } from '../envelopes/documents'
import { getEnvelopeRow, type EnvelopeRow } from '../envelopes/load'
import { recipients } from '../envelopes/schema'
import { envelopeUrl } from '../envelopes/service'
import { readVerifiedForServing } from '../files/integrity'
import { FileIntegrityError } from '../files/service'
import { notifyCompleted } from '../notifications/notify'
import { persistedVerificationMethod } from '../signing/persisted-verification'
import { signingTokens } from '../signing/schema'
import { hashToken, issueSigningToken, signLink } from '../signing/tokens'
import { completionDeliveries } from './schema'

// Durable completion mail (task #66). The publish transaction writes one `completion_deliveries` row per party;
// this dispatcher sends them, at least once, with retries and backoff, from the inline completion call and from
// the completion-mail job. Each attempt claims its row with a lease and finalizes only while it still holds it.
// Recipient links are issued per attempt (a failed attempt's token is revoked), valid until the download window
// closes; the sender's link is the dashboard. A crash after the mail left but before the row was marked sent can
// repeat that one mail after the lease expires: delivery is at-least-once, never lost.

/** Completion emails attach the PDF only up to this size (decision product:limits). */
export const ATTACH_MAX_BYTES = 10 * 1024 * 1024
export const MAX_DELIVERY_ATTEMPTS = 8
const DELIVERY_LEASE_MS = 5 * 60_000

type DeliveryRow = typeof completionDeliveries.$inferSelect

/**
 * Whether a completion mail may carry the signed PDF (tasks #79, #129). Recipients protected by any verification
 * (access code, SMS code, future ID checks) only get the link, which asks for it again; nobody gets an
 * attachment over the size threshold.
 */
export function completionAttachmentAllowed(input: { sizeBytes: number; protectedRecipient: boolean; maxBytes?: number }): boolean {
  return !input.protectedRecipient && input.sizeBytes <= (input.maxBytes ?? ATTACH_MAX_BYTES)
}

/**
 * Does opening this recipient's link need more than the link itself? Access code (community) or any plugin
 * verification (hooks.recipientVerificationRequired, e.g. ee SMS). Fails closed: if the plugin cannot answer,
 * the recipient is treated as protected and gets the link only.
 */
async function recipientIsProtected(
  deps: Deps,
  input: { envelopeId: string; workspaceId: string; recipientId: string; hasAccessCode: boolean },
): Promise<boolean> {
  if (input.hasAccessCode) return true
  const hook = deps.hooks.recipientVerificationRequired
  if (!hook) {
    // No plugin loaded: a requirement it stored earlier still protects the recipient (task #207).
    try {
      return (await persistedVerificationMethod(deps.db, input.recipientId)) !== null
    } catch (err) {
      deps.log.error('stored verification lookup failed; mailing the link only', { envelopeId: input.envelopeId, recipientId: input.recipientId, err })
      return true
    }
  }
  try {
    return await hook({ envelopeId: input.envelopeId, workspaceId: input.workspaceId, recipientId: input.recipientId })
  } catch (err) {
    deps.log.error('recipient verification lookup failed; mailing the link only', { envelopeId: input.envelopeId, recipientId: input.recipientId, err })
    return true
  }
}

/** Delay before retry number `attempts + 1`: 1, 2, 4 … minutes, capped at one hour. */
export function deliveryBackoffMs(attempts: number): number {
  return Math.min(60 * 60_000, 60_000 * 2 ** Math.max(0, attempts - 1))
}

/** The delivery rows for a just-published completion (called inside the publish transaction). */
export async function enqueueCompletionMail(
  deps: Pick<Deps, 'clock'>,
  tx: Tx,
  input: {
    envelopeId: string
    sender: { id: string; name: string; email: string; closed?: boolean }
    recipients: { id: string; name: string; email: string }[]
  },
): Promise<void> {
  const now = deps.clock()
  const base = { envelopeId: input.envelopeId, status: 'pending' as const, attempts: 0, nextAttemptAt: now, createdAt: now, updatedAt: now }
  const rows: (typeof completionDeliveries.$inferInsert)[] = []
  if (input.sender.email && !input.sender.closed) rows.push({ ...base, party: 'sender', userId: input.sender.id, name: input.sender.name, email: input.sender.email })
  for (const r of input.recipients) {
    if (r.email === input.sender.email) continue // the sender downloads from the dashboard
    rows.push({ ...base, party: r.id, recipientId: r.id, name: r.name, email: r.email })
  }
  if (rows.length) await tx.insert(completionDeliveries).values(rows).onConflictDoNothing()
}

interface EnvelopeMailContext {
  envelope: EnvelopeRow
  branding: Branding | null
  /** Verified completed PDF bytes, or null when they cannot be attached (too large, unreadable, wrong digest). */
  pdf: Uint8Array | null
}

async function mailContext(deps: Deps, envelopeId: string): Promise<EnvelopeMailContext> {
  const envelope = await getEnvelopeRow(deps.db, envelopeId)
  const branding = await deps.hooks.branding(envelope.workspaceId).catch(() => null)
  let pdf: Uint8Array | null = null
  if (envelope.completedFileId) {
    try {
      // Never mail bytes other than the ones certified: verified against the files row and completedSha256
      // (a mismatch is reported on the audit trail); the mail falls back to the link.
      const { file, bytes } = await readVerifiedForServing(deps, envelope.completedFileId, { expectSha256: envelope.completedSha256 }, {
        workspaceId: envelope.workspaceId, envelopeId, file: 'completed', filename: derivedFilename(envelope.title, ' (signed)'),
        channel: 'email_attachment', actor: SYSTEM_ACTOR, meta: NO_REQUEST,
      })
      if (file.sizeBytes <= ATTACH_MAX_BYTES) pdf = bytes
    } catch (err) {
      const integrity = err instanceof FileIntegrityError
      deps.log.error(integrity ? 'completed PDF failed its integrity check; mailing links only' : 'completed PDF unreadable; mailing links only', { envelopeId, err })
    }
  }
  return { envelope, branding, pdf }
}

type Claim = { row: DeliveryRow; leaseId: string; url: string; tokenHash: string | null; hasAccessCode: boolean } | null

async function claimDelivery(deps: Deps, ctx: EnvelopeMailContext, envelopeId: string, party: string): Promise<Claim> {
  const leaseId = randomUUID()
  return runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const [row] = await tx
      .update(completionDeliveries)
      .set({ leaseId, leaseUntil: new Date(now.getTime() + DELIVERY_LEASE_MS), updatedAt: now })
      .where(
        and(
          eq(completionDeliveries.envelopeId, envelopeId),
          eq(completionDeliveries.party, party),
          eq(completionDeliveries.status, 'pending'),
          lte(completionDeliveries.nextAttemptAt, now),
          or(isNull(completionDeliveries.leaseUntil), lte(completionDeliveries.leaseUntil, now)),
        ),
      )
      .returning()
    if (!row) return null
    if (!row.recipientId) return { row, leaseId, url: envelopeUrl(deps, envelopeId), tokenHash: null, hasAccessCode: false }

    const completedAt = ctx.envelope.completedAt ?? now
    const downloadUntil = new Date(completedAt.getTime() + deps.config.signerDownloadDays * 86_400_000)
    const [recipient] = await tx.select({ accessCodeHash: recipients.accessCodeHash }).from(recipients).where(eq(recipients.id, row.recipientId)).limit(1)
    if (!recipient || downloadUntil.getTime() <= now.getTime()) {
      // Nothing usable to send any more: the recipient is gone or the download window closed.
      await tx
        .update(completionDeliveries)
        .set({ status: 'failed', leaseId: null, leaseUntil: null, lastError: recipient ? 'download_window_closed' : 'recipient_removed', updatedAt: now })
        .where(and(eq(completionDeliveries.envelopeId, envelopeId), eq(completionDeliveries.party, party)))
      return null
    }
    const token = await issueSigningToken(deps, tx, { envelopeId, recipientId: row.recipientId, expiresAt: downloadUntil })
    return { row, leaseId, url: signLink(deps.config.appUrl, token), tokenHash: hashToken(token), hasAccessCode: !!recipient.accessCodeHash }
  })
}

async function finalizeDelivery(deps: Deps, claim: NonNullable<Claim>, ok: boolean, error: string | null): Promise<void> {
  const { row, leaseId } = claim
  await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const mine = and(
      eq(completionDeliveries.envelopeId, row.envelopeId),
      eq(completionDeliveries.party, row.party),
      eq(completionDeliveries.leaseId, leaseId),
    )
    const attempts = row.attempts + 1
    if (ok) {
      await tx
        .update(completionDeliveries)
        .set({ status: 'sent', attempts, sentAt: now, leaseId: null, leaseUntil: null, lastError: null, updatedAt: now })
        .where(mine)
      return
    }
    // The link of a failed attempt never reached anyone: revoke it so only delivered links stay live.
    if (claim.tokenHash) await tx.update(signingTokens).set({ revokedAt: now }).where(eq(signingTokens.tokenHash, claim.tokenHash))
    const gaveUp = attempts >= MAX_DELIVERY_ATTEMPTS
    await tx
      .update(completionDeliveries)
      .set({
        status: gaveUp ? 'failed' : 'pending',
        attempts,
        nextAttemptAt: new Date(now.getTime() + deliveryBackoffMs(attempts)),
        leaseId: null,
        leaseUntil: null,
        lastError: error ?? 'mail_send_failed',
        updatedAt: now,
      })
      .where(mine)
  })
}

/**
 * Send every due completion mail (optionally of one envelope). Returns how many were sent. Never throws for a
 * single delivery: failures are recorded on the row and retried with backoff.
 */
export async function dispatchCompletionMail(deps: Deps, opts: { envelopeId?: string; limit?: number } = {}): Promise<number> {
  const now = deps.clock()
  const due = await deps.db
    .select({ envelopeId: completionDeliveries.envelopeId, party: completionDeliveries.party })
    .from(completionDeliveries)
    .where(
      and(
        eq(completionDeliveries.status, 'pending'),
        lte(completionDeliveries.nextAttemptAt, now),
        or(isNull(completionDeliveries.leaseUntil), lte(completionDeliveries.leaseUntil, now)),
        opts.envelopeId ? eq(completionDeliveries.envelopeId, opts.envelopeId) : undefined,
      ),
    )
    .orderBy(asc(completionDeliveries.nextAttemptAt))
    .limit(opts.limit ?? 100)

  const contexts = new Map<string, Promise<EnvelopeMailContext>>()
  let sent = 0
  for (const { envelopeId, party } of due) {
    try {
      let ctxPromise = contexts.get(envelopeId)
      if (!ctxPromise) contexts.set(envelopeId, (ctxPromise = mailContext(deps, envelopeId)))
      const ctx = await ctxPromise
      const claim = await claimDelivery(deps, ctx, envelopeId, party)
      if (!claim) continue
      let ok = false
      let error: string | null = null
      try {
        // Asked outside the claim transaction: plugins read with their own connection.
        const protectedRecipient = claim.row.recipientId
          ? await recipientIsProtected(deps, {
              envelopeId,
              workspaceId: ctx.envelope.workspaceId,
              recipientId: claim.row.recipientId,
              hasAccessCode: claim.hasAccessCode,
            })
          : false
        const attach = ctx.pdf && completionAttachmentAllowed({ sizeBytes: ctx.pdf.byteLength, protectedRecipient })
        ok = await notifyCompleted(deps, {
          envelope: ctx.envelope,
          to: { name: claim.row.name, email: claim.row.email, recipientId: claim.row.recipientId ?? undefined, userId: claim.row.userId ?? undefined },
          downloadUrl: claim.url,
          isSender: claim.row.party === 'sender',
          attachment: attach && ctx.pdf ? { filename: derivedFilename(ctx.envelope.title, ' (signed)'), content: ctx.pdf } : null,
          branding: ctx.branding,
        })
      } catch (err) {
        error = err instanceof Error ? err.message.slice(0, 500) : 'mail_send_failed'
      }
      await finalizeDelivery(deps, claim, ok, error)
      if (ok) sent++
    } catch (err) {
      deps.log.error('completion mail dispatch failed', { envelopeId, party, err })
    }
  }
  return sent
}
