import type { ReactNode } from 'react'

/**
 * Clean "being built" screen used by feature routes until their real screen lands.
 * Feature agents replace the usage in their own feature folder; do not ship it in finished features.
 */
export function InProgress({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="qs-in-progress">
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </main>
  )
}
