import type { SendProblem } from '@quillsign/core'
import { inArray } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { users } from '../auth/schema'

// Who may send (security #95 / #123), shared by the envelope send and ee bulk send (task #170) so the rule
// lives in one place. Content rules (documents, signers, fields, page limits) stay in core validateForSend.

export const EMAIL_NOT_VERIFIED_MESSAGE = 'Verify your email address before sending. Check your inbox for the link.'
const NOT_READY_MESSAGE = 'This envelope is not ready to send yet.'

/**
 * Cloud mode: every given user (the acting user and the sender the invitations name) has a verified email.
 * undefined when the rule does not apply (self-host), matching validateForSend's `emailVerified` input.
 */
export async function sendersEmailVerified(deps: Pick<Deps, 'config'>, db: Db | Tx, userIds: readonly string[]): Promise<boolean | undefined> {
  if (deps.config.mode !== 'cloud') return undefined
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return true
  const rows = await db.select({ id: users.id, verifiedAt: users.emailVerifiedAt }).from(users).where(inArray(users.id, ids))
  const verified = new Set(rows.filter((r) => r.verifiedAt !== null).map((r) => r.id))
  return ids.every((id) => verified.has(id))
}

/** Problems that stop this user from sending any envelope at all, before a draft exists (empty = may send). */
export async function senderSendProblems(deps: Pick<Deps, 'config' | 'db'>, userId: string): Promise<SendProblem[]> {
  return (await sendersEmailVerified(deps, deps.db, [userId])) === false ? [{ code: 'email_not_verified' }] : []
}

/** One sentence per distinct problem, for places that show only a message (bulk send rows, batch failure). */
export function describeSendProblems(problems: readonly SendProblem[]): string {
  if (problems.length === 0) return NOT_READY_MESSAGE
  return [...new Set(problems.map(describeSendProblem))].join(' ')
}

function describeSendProblem(p: SendProblem): string {
  switch (p.code) {
    case 'email_not_verified':
      return EMAIL_NOT_VERIFIED_MESSAGE
    case 'no_documents':
      return 'The envelope has no document.'
    case 'no_signers':
      return 'The envelope has no signer.'
    case 'signer_without_signature_field':
      return 'Every signer needs at least one signature field.'
    case 'field_out_of_bounds':
      return 'A field lies outside its page.'
    case 'too_many_pages':
      return `The documents have ${p.pages} pages; your plan allows ${p.limit}.`
    case 'too_many_signers':
      return `The envelope has ${p.signers} signers; your plan allows ${p.limit}.`
  }
}

/**
 * 422 send_blocked listing every problem in details. An unverified email leads the message (it blocks every
 * send and the fix is outside the envelope); otherwise the generic message, with details saying what to fix.
 */
export function sendBlocked(problems: SendProblem[]): AppError {
  const message = problems.some((p) => p.code === 'email_not_verified') ? EMAIL_NOT_VERIFIED_MESSAGE : NOT_READY_MESSAGE
  return new AppError('send_blocked', message, problems)
}
