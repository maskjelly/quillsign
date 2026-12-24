import type { Envelope, Recipient } from '@quillsign/core'

/** Remind is for emailed signers who have their link but haven't finished (embedded signers sign in the sender's app: 409). */
export const canRemind = (env: Envelope, r: Recipient) =>
  env.status === 'sent' && r.role === 'signer' && r.delivery !== 'embedded' && (r.status === 'sent' || r.status === 'viewed')

export const isEmbedded = (r: Recipient) => r.delivery === 'embedded'

/** Correct name/email while the envelope is out and this person hasn't acted. */
export const canCorrect = (env: Envelope, r: Recipient) => env.status === 'sent' && r.status !== 'signed' && r.status !== 'declined'

export type QueryAction = 'remind' | 'correct' | 'void'

/**
 * Resolve `?action=remind|correct|void[&recipient=<id>]` (dashboard row menus link here).
 * Without a recipient id, picks who the envelope is waiting on: the eligible signer earliest in the order.
 */
export function actionFromQuery(env: Envelope, search: string): { kind: 'remind' | 'correct'; recipient: Recipient } | { kind: 'void' } | { kind: 'none'; action: QueryAction } | null {
  const params = new URLSearchParams(search)
  const action = params.get('action')
  if (action !== 'remind' && action !== 'correct' && action !== 'void') return null
  if (action === 'void') return env.status === 'sent' ? { kind: 'void' } : { kind: 'none', action }
  const ok = action === 'remind' ? canRemind : canCorrect
  const wanted = params.get('recipient')
  const candidates = env.recipients
    .filter((r) => ok(env, r))
    .sort((a, b) => (a.role === b.role ? a.routingOrder - b.routingOrder : a.role === 'signer' ? -1 : 1))
  const recipient = (wanted ? candidates.find((r) => r.id === wanted) : undefined) ?? candidates[0]
  return recipient ? { kind: action, recipient } : { kind: 'none', action }
}
