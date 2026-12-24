import { cx } from '../ui'

export interface LogoProps {
  /** Show "Quillsign" next to the mark. */
  wordmark?: boolean
  /** sm 20/15 (dense bars) · md 26/20 (app, default) · lg 28/22 (marketing nav, auth). */
  size?: 'sm' | 'md' | 'lg'
  /** Kept for API compatibility; design v3 D is monochrome, both tones render the ink mark. */
  tone?: 'accent' | 'navy'
  /** inverse = white mark with ink nib (dark footer). */
  inverse?: boolean
  className?: string
}

const MARK_PX = { sm: 20, md: 26, lg: 28 } as const

/**
 * Quillsign mark + wordmark (design v3 D): ink rounded square (radius 7/26) with a white pen nib, wordmark
 * Geist 600 with −0.04em tracking. The SVG is self-sized and self-coloured; shell.css (.qs-logo) adds the
 * wordmark type. The `brand` class is kept for existing selectors.
 */
export function Logo({ wordmark = true, size = 'md', tone = 'accent', inverse = false, className }: LogoProps) {
  const px = MARK_PX[size]
  const bg = inverse ? '#ffffff' : 'var(--qs-ink)'
  const fg = inverse ? '#09090b' : 'var(--qs-surface)'
  return (
    <span className={cx('brand qs-logo', `qs-logo--${size}`, tone === 'navy' && 'qs-logo--navy', className)}>
      <svg className="qs-logo__mark" viewBox="0 0 26 26" width={px} height={px} aria-hidden focusable="false">
        <rect width="26" height="26" rx="7" fill={bg} />
        {/* pen nib (lucide pen-tool geometry, scaled into a 16px box centred at 13,13) */}
        <g transform="translate(5 5) scale(0.6667)" fill="none" stroke={fg} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15.707 21.293a1 1 0 0 1-1.414 0l-1.586-1.586a1 1 0 0 1 0-1.414l5.586-5.586a1 1 0 0 1 1.414 0l1.586 1.586a1 1 0 0 1 0 1.414z" />
          <path d="m18 13-1.375-6.874a1 1 0 0 0-.746-.776L3.235 2.028a1 1 0 0 0-1.207 1.207L5.35 15.879a1 1 0 0 0 .776.746L13 18" />
          <path d="m2.3 2.3 7.286 7.286" />
          <circle cx="11" cy="11" r="2" />
        </g>
      </svg>
      {wordmark && <span className="qs-logo__word">Quillsign</span>}
    </span>
  )
}
