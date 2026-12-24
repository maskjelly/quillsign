import type { ReactNode } from 'react'
import type { FieldKind, SavedMark } from '../../components/pdf/types'

// The MVP's own field-type icons (decision design:brand keeps them as our field icons).
const PATHS: Record<FieldKind, ReactNode> = {
  signature: <path d="M3 17c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4" />,
  initials: <path d="M5 18V6l5 12 5-12v12" />,
  text: <path d="M5 6h14M12 6v13" />,
  date: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
}

/** Tool tile icon; shows the saved mark instead once the user has one. */
export function ToolIcon({ kind, mark }: { kind: FieldKind; mark?: SavedMark }) {
  if (mark)
    return (
      <span className="tool-icon has-mark">
        <img src={mark.dataUrl} alt="" />
      </span>
    )
  return (
    <span className="tool-icon" aria-hidden>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        {PATHS[kind]}
      </svg>
    </span>
  )
}
