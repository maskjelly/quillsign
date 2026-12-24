import type { ReactNode } from 'react'

/** Small neutral/tone tag for option summaries ("Access code", "Locked"). Composer-local, not a status badge. */
export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'accent' | 'warning'; children: ReactNode }) {
  return <span className={`qsc-badge is-${tone}`}>{children}</span>
}
