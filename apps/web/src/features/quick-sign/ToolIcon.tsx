import { Calendar, PenLine, Signature, SquareCheck, Type, type LucideIcon } from 'lucide-react'
import type { FieldKind, SavedMark } from '../../components/pdf/types'

const ICONS: Record<FieldKind, LucideIcon> = {
  signature: Signature,
  initials: PenLine,
  text: Type,
  date: Calendar,
  check: SquareCheck,
}

/** Tool row icon (lucide, design v3 D). On phones the saved mark replaces it once there is one. */
export function ToolIcon({ kind, mark }: { kind: FieldKind; mark?: SavedMark }) {
  const Icon = ICONS[kind]
  return (
    <span className={mark ? 'tool-icon has-mark' : 'tool-icon'} aria-hidden>
      <Icon size={16} strokeWidth={1.5} className="tool-icon__glyph" />
      {mark && <img src={mark.dataUrl} alt="" className="tool-icon__mark" />}
    </span>
  )
}
