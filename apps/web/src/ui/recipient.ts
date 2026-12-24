// Recipient colour + initials helpers (decision design:recipient-colors).

/** Slot 1..8 for a stored colorIndex (0..7). */
export function recipientSlot(colorIndex: number): number {
  const i = Number.isFinite(colorIndex) ? Math.abs(Math.trunc(colorIndex)) : 0
  return (i % 8) + 1
}

/** CSS var for a recipient colour, e.g. var(--qs-recipient-3-fg). */
export function recipientColorVar(colorIndex: number, part: 'fg' | 'bg'): string {
  return `var(--qs-recipient-${recipientSlot(colorIndex)}-${part})`
}

/** "Dana Okafor" -> "DO"; "cher" -> "CH"; falls back to the email's local part. */
export function initialsOf(name: string | null | undefined, email?: string | null): string {
  const source = (name ?? '').trim() || (email ?? '').split('@')[0] || ''
  const words = source.split(/[\s._-]+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase()
}
