import type { CSSProperties } from 'react'
import type { FieldKind } from '@quillsign/core'

// Recipient colours and envelope field metadata (DESIGN.md §3.3, decision design:recipient-colors).
// Shared by the builder, the envelope detail preview and the signer page.

export const RECIPIENT_COLOR_COUNT = 8

/** CSS variables for a recipient colour slot; use as `style` on a field, avatar or dot. */
export function recipientColorStyle(colorIndex: number): CSSProperties {
  const n = (((colorIndex % RECIPIENT_COLOR_COUNT) + RECIPIENT_COLOR_COUNT) % RECIPIENT_COLOR_COUNT) + 1
  return {
    '--qs-r-fg': `var(--qs-recipient-${n}-fg)`,
    '--qs-r-bg': `var(--qs-recipient-${n}-bg)`,
  } as CSSProperties
}

/** "Dana Okafor" -> "DO", "mo@x.com" -> "MO". Never empty. */
export function recipientInitials(name: string, email = ''): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase()
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
  const local = email.split('@')[0] ?? ''
  return (local.slice(0, 2) || '?').toUpperCase()
}

/** Next colour slot for a newly added recipient: the first unused slot, else cycle. */
export function nextColorIndex(used: number[]): number {
  for (let i = 0; i < RECIPIENT_COLOR_COUNT; i++) if (!used.includes(i)) return i
  return used.length % RECIPIENT_COLOR_COUNT
}

export interface FieldKindMeta {
  label: string
  /** Shown in the palette under the label. */
  hint: string
  /** Filled in automatically when the recipient signs. */
  auto: boolean
  /** Signer-facing call to action on the field (DESIGN §5.8). */
  action: string
}

export const FIELD_KINDS: FieldKind[] = ['signature', 'initials', 'name', 'email', 'date_signed', 'text', 'checkbox']

export const FIELD_KIND_META: Record<FieldKind, FieldKindMeta> = {
  signature: { label: 'Signature', hint: 'Their full signature', auto: false, action: 'Sign here' },
  initials: { label: 'Initials', hint: 'For “initial here” boxes', auto: false, action: 'Initial here' },
  name: { label: 'Full name', hint: 'Auto-filled', auto: true, action: 'Name' },
  email: { label: 'Email', hint: 'Auto-filled', auto: true, action: 'Email' },
  date_signed: { label: 'Date signed', hint: 'Auto-filled', auto: true, action: 'Date' },
  text: { label: 'Text', hint: 'Anything they type', auto: false, action: 'Fill in' },
  checkbox: { label: 'Checkbox', hint: 'A box they tick', auto: false, action: 'Check' },
}

export const isTextLikeKind = (k: FieldKind) => k === 'name' || k === 'email' || k === 'date_signed' || k === 'text'
