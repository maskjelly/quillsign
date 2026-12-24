import { cx } from '../ui'

export interface LogoProps {
  /** Show "Quillsign" next to the mark. */
  wordmark?: boolean
  /** sm 20/15 (dense bars) · md 24/17 (app topbar, default) · lg 28/19 (marketing, auth). */
  size?: 'sm' | 'md' | 'lg'
  /** accent = Quill blue mark; navy = monochrome contexts. */
  tone?: 'accent' | 'navy'
  className?: string
}

const MARK_PX = { sm: 20, md: 24, lg: 28 } as const

/**
 * Quillsign mark + wordmark (DESIGN.md §2): signature-stroke glyph in a radius-7 rounded square, wordmark
 * Inter 600 with −0.02em tracking in --qs-text, 8px after the mark. Sized by `size`; the SVG is self-sizing
 * and self-coloured, shell.css (.qs-logo) adds the wordmark type. The `brand` class is kept for existing selectors.
 */
export function Logo({ wordmark = true, size = 'md', tone = 'accent', className }: LogoProps) {
  const px = MARK_PX[size]
  // Self-contained: explicit size and colours on the SVG so the mark renders correctly wherever it is used,
  // even before/without shell.css (which only adds the wordmark type and the navy variant).
  return (
    <span className={cx('brand qs-logo', `qs-logo--${size}`, tone === 'navy' && 'qs-logo--navy', className)}>
      <svg className="qs-logo__mark" viewBox="0 0 32 32" width={px} height={px} aria-hidden focusable="false">
        <rect width="32" height="32" rx="7" fill={tone === 'navy' ? 'var(--qs-text)' : 'var(--qs-accent)'} />
        <path
          d="M7 21c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4"
          fill="none"
          stroke={tone === 'navy' ? 'var(--qs-surface)' : 'var(--qs-text-on-accent)'}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {wordmark && <span className="qs-logo__word">Quillsign</span>}
    </span>
  )
}
