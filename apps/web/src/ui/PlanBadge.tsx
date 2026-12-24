import { Lock, Sparkles } from 'lucide-react'
import { cx } from './cx'

/** Small outline pill with the plan name next to commercial features (decision design:locked-features). */
export function PlanBadge({ plan, locked = true, className }: { plan: string; locked?: boolean; className?: string }) {
  return (
    <span className={cx('qs-plan-badge', className)} title={locked ? `Available on ${plan}` : `Included in ${plan}`}>
      {locked ? <Lock size={11} aria-hidden /> : <Sparkles size={11} aria-hidden />}
      <span>
        <span className="qs-visually-hidden">{locked ? 'Requires ' : 'Included in '}</span>
        {plan}
      </span>
    </span>
  )
}
