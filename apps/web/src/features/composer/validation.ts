import type { SendProblem } from '@quillsign/core'
import { isValidEmail, signersOf, type DraftState } from './model'

// Pre-send checks shown on the Review step (DESIGN §5.6 step 4). The server re-checks everything at
// send (ARCHITECTURE §4.1 send preconditions) and its SendProblem[] is mapped through the same copy.

export type StepId = 'documents' | 'recipients' | 'fields' | 'review'

export const STEPS: { id: StepId; label: string }[] = [
  { id: 'documents', label: 'Documents' },
  { id: 'recipients', label: 'Recipients' },
  { id: 'fields', label: 'Fields' },
  { id: 'review', label: 'Review' },
]

export interface Problem {
  step: StepId
  message: string
  /** Blocking problems disable Send; warnings are informational. */
  blocking: boolean
}

export function draftProblems(d: DraftState): Problem[] {
  const out: Problem[] = []
  if (!d.documents.length) out.push({ step: 'documents', blocking: true, message: 'Add at least one PDF.' })
  const signers = signersOf(d.recipients)
  if (!signers.length) out.push({ step: 'recipients', blocking: true, message: 'Add at least one signer.' })
  for (const r of d.recipients) {
    const who = r.name.trim() || r.email.trim() || 'A recipient'
    if (!r.name.trim()) out.push({ step: 'recipients', blocking: true, message: `${who} needs a name.` })
    if (!isValidEmail(r.email)) out.push({ step: 'recipients', blocking: true, message: `${who} needs a valid email address.` })
  }
  const seen = new Map<string, number>()
  for (const r of d.recipients) {
    const e = r.email.trim().toLowerCase()
    if (e) seen.set(e, (seen.get(e) ?? 0) + 1)
  }
  for (const [email, n] of seen) {
    if (n > 1) out.push({ step: 'recipients', blocking: false, message: `${email} is added ${n} times. That’s fine if it’s intended.` })
  }
  for (const s of signers) {
    if (!d.fields.some((f) => f.recipientKey === s.key && f.kind === 'signature')) {
      out.push({ step: 'fields', blocking: true, message: `${s.name.trim() || s.email || 'A signer'} has no signature field.` })
    }
  }
  return out
}

/** Server SendProblem -> user copy (recipient names resolved from the draft). */
export function sendProblemMessage(p: SendProblem, d: DraftState): Problem {
  const nameOf = (id: string) => {
    const r = d.recipients.find((x) => x.id === id)
    return r ? r.name || r.email : 'A signer'
  }
  switch (p.code) {
    case 'no_documents':
      return { step: 'documents', blocking: true, message: 'Add at least one PDF.' }
    case 'no_signers':
      return { step: 'recipients', blocking: true, message: 'Add at least one signer.' }
    case 'signer_without_signature_field':
      return { step: 'fields', blocking: true, message: `${nameOf(p.recipientId)} has no signature field.` }
    case 'field_out_of_bounds':
      return { step: 'fields', blocking: true, message: 'A field sits outside its page. Move it back onto the page.' }
    case 'too_many_pages':
      return { step: 'documents', blocking: true, message: `Your plan allows ${p.limit} pages per envelope; this one has ${p.pages}.` }
    case 'too_many_signers':
      return { step: 'recipients', blocking: true, message: `Your plan allows ${p.limit} signers per envelope; this one has ${p.signers}.` }
    case 'email_not_verified':
      return { step: 'review', blocking: true, message: 'Verify your email address before sending. Check your inbox for the link.' }
  }
}

export const stepHasBlocking = (problems: Problem[], step: StepId) => problems.some((p) => p.step === step && p.blocking)
