import { Lock } from 'lucide-react'
import { Skeleton } from '../../ui'

/**
 * Shown while pdf.js opens the dropped file: the same layout as the workspace, so nothing jumps
 * when the real pages arrive (DESIGN.md §1.4 principle 14).
 */
export function WorkspaceSkeleton() {
  return (
    <div className="workspace qs-quick-skeleton" aria-busy="true">
      <aside className="sidebar qs-quick-panel" aria-label="Add to document">
        <section className="qs-quick-section">
          <Skeleton width={96} height={10} />
          <Skeleton width="80%" height={12} className="qs-quick-skeleton__hint" />
          <div className="qs-quick-tools">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} height={64} radius={8} className={i === 0 ? 'is-wide' : undefined} />
            ))}
          </div>
        </section>
        <p className="privacy qs-quick-privacy">
          <Lock size={14} strokeWidth={1.75} aria-hidden /> Your document never leaves this browser. Nothing is uploaded.
        </p>
      </aside>
      <div className="qs-quick-stage">
        <div className="viewer qs-quick-viewer">
          <div className="qs-quick-skeleton__page" role="status">
            <span className="qs-visually-hidden">Opening document…</span>
            <Skeleton width="42%" height={14} />
            <Skeleton width="90%" height={8} />
            <Skeleton width="84%" height={8} />
            <Skeleton width="88%" height={8} />
            <Skeleton width="60%" height={8} />
            <Skeleton width="90%" height={8} className="qs-quick-skeleton__gap" />
            <Skeleton width="76%" height={8} />
            <Skeleton width="82%" height={8} />
          </div>
        </div>
      </div>
    </div>
  )
}
