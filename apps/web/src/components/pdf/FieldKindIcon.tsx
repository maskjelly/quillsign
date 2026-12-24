import type { FieldKind } from '@quillsign/core'

/** Field-type icons: the MVP's own tool icons + matching strokes for the new kinds (24px grid, 1.75 stroke like Lucide). */
const PATHS: Record<FieldKind, React.ReactNode> = {
  signature: <path d="M3 17c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4" />,
  initials: <path d="M5 18V6l5 12 5-12v12" />,
  name: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c1.2-3.6 3.8-5.5 7-5.5s5.8 1.9 7 5.5" />
    </>
  ),
  email: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path d="M4 7l8 6 8-6" />
    </>
  ),
  date_signed: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  text: <path d="M5 6h14M12 6v13" />,
  checkbox: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="M8 12.5l2.8 2.8L16.5 9" />
    </>
  ),
}

export function FieldKindIcon({ kind, size = 20, className }: { kind: FieldKind; size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {PATHS[kind]}
    </svg>
  )
}
