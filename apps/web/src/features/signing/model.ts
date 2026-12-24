import type { DocumentInfo, FieldKind, MarkMethod, SignerField } from '@quillsign/core'

// Pure signer-flow rules (DESIGN.md §5.8.3, decision design:signer-flow). No React here.

export type MarkKind = 'signature' | 'initials'

/** A signature or initials mark adopted in this session (kept in memory only, never on the device). */
export interface AdoptedMarkLocal {
  dataUrl: string
  aspect: number
  method: MarkMethod
}

/** Everything the signer has entered so far. Submitted once, at the end (v1: no partial save). */
export interface SigningDraft {
  /** text / name / checkbox values by field id. Checkbox: 'true' | 'false'. */
  values: Record<string, string>
  marks: Partial<Record<MarkKind, AdoptedMarkLocal>>
  /** Signature / initials fields the signer has tapped to apply their mark. */
  applied: Record<string, true>
}

export const emptyDraft = (): SigningDraft => ({ values: {}, marks: {}, applied: {} })

export const isMarkKind = (k: FieldKind): k is MarkKind => k === 'signature' || k === 'initials'

/** Filled in by Quillsign, not by the signer: shown dimmed, never a step. */
export const isAutoFilled = (f: SignerField) => f.kind === 'email' || f.kind === 'date_signed' || (f.kind === 'name' && !!f.prefill)

/**
 * A text or checkbox value the sender filled in before sending (bulk-send CSV, template prefill; task #131). It is
 * shown pre-entered and the signer can change it. A checkbox prefill only counts when it ticks the box.
 */
export const isPrefilled = (f: SignerField) =>
  f.mine && (f.kind === 'text' ? !!f.prefill?.trim() : f.kind === 'checkbox' ? f.prefill === 'true' : false)

/** Own fields the signer acts on, in the guided order. */
export const isStep = (f: SignerField) => f.mine && !isAutoFilled(f)

/**
 * Required steps. Signature and initials are always required: the submit contract carries one adopted mark per
 * kind and the server stamps it on all of the recipient's fields of that kind (board question, task #15).
 */
export const isRequiredStep = (f: SignerField) => isStep(f) && (f.required || isMarkKind(f.kind))

/** Reading order: document position, page, then top-to-bottom, then left-to-right (rows within 4pt). */
export function readingOrder(fields: SignerField[], documents: DocumentInfo[]): SignerField[] {
  const pos = new Map(documents.map((d) => [d.id, d.position]))
  return [...fields].sort((a, b) => {
    const d = (pos.get(a.documentId) ?? 0) - (pos.get(b.documentId) ?? 0)
    if (d) return d
    if (a.page !== b.page) return a.page - b.page
    if (Math.abs(a.y - b.y) > 4) return a.y - b.y
    return a.x - b.x
  })
}

/** Current value of an own field, including prefills (name from the invitation, sender's text/checkbox values). */
export function valueOf(f: SignerField, draft: SigningDraft): string {
  const v = draft.values[f.id]
  if (v !== undefined) return v
  if (f.kind === 'checkbox') return f.prefill === 'true' ? 'true' : 'false'
  return f.prefill ?? ''
}

export function isComplete(f: SignerField, draft: SigningDraft): boolean {
  if (isMarkKind(f.kind)) return !!draft.applied[f.id] && !!draft.marks[f.kind]
  if (f.kind === 'checkbox') return valueOf(f, draft) === 'true'
  if (f.kind === 'email' || f.kind === 'date_signed') return true
  return valueOf(f, draft).trim().length > 0
}

/** Has the signer done anything with this field (used for optional fields)? */
export function isTouched(f: SignerField, draft: SigningDraft): boolean {
  if (isMarkKind(f.kind)) return !!draft.applied[f.id]
  if (draft.values[f.id] === undefined && isPrefilled(f)) return true
  return draft.values[f.id] !== undefined && (f.kind !== 'checkbox' || draft.values[f.id] === 'true')
}

export const KIND_LABEL: Record<FieldKind, string> = {
  signature: 'Signature',
  initials: 'Initials',
  name: 'Full name',
  email: 'Email',
  date_signed: 'Date signed',
  text: 'Text',
  checkbox: 'Checkbox',
}

/** Field name for the nav bar and announcements: the sender's label when set. */
export const fieldName = (f: SignerField) => f.label?.trim() || KIND_LABEL[f.kind]

/** The tag shown beside the current field. */
export function tagText(f: SignerField, draft: SigningDraft): string {
  const optional = !isRequiredStep(f)
  let t: string
  if (f.kind === 'signature') t = draft.applied[f.id] && draft.marks.signature ? 'Signed' : draft.marks.signature ? 'Tap to sign' : 'Sign here'
  else if (f.kind === 'initials') t = draft.applied[f.id] && draft.marks.initials ? 'Initialled' : draft.marks.initials ? 'Tap to initial' : 'Initial here'
  else if (f.kind === 'checkbox') t = 'Check'
  else t = 'Fill in'
  return optional ? `${t} · Optional` : t
}

export function initialsOf(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/** Shape the submit body (SubmitSigningRequest values): text, name and every own checkbox. */
export function draftValues(fields: SignerField[], draft: SigningDraft): { fieldId: string; value: string }[] {
  const out: { fieldId: string; value: string }[] = []
  for (const f of fields) {
    if (!f.mine) continue
    if (f.kind === 'checkbox') out.push({ fieldId: f.id, value: valueOf(f, draft) === 'true' ? 'true' : 'false' })
    else if (f.kind === 'text' || f.kind === 'name') {
      const v = valueOf(f, draft).trim()
      if (v) out.push({ fieldId: f.id, value: v })
    }
  }
  return out
}

/** Today's date as the server will stamp it (Intl en-US long, signer's time zone). */
export const todayLong = () => new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date())

export const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}
