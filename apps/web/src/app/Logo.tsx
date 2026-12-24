/** Quillsign mark (MVP logo) + optional wordmark. */
export function Logo({ wordmark = true }: { wordmark?: boolean }) {
  return (
    <span className="brand">
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
        <rect width="32" height="32" rx="8" fill="var(--qs-accent)" />
        <path
          d="M7 21c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4"
          fill="none"
          stroke="#fff"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {wordmark && <span>Quillsign</span>}
    </span>
  )
}
