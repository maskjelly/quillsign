import { Link } from 'react-router'
import { useEntitlements } from '../lib/session'
import { cx, PlanBadge, plural, ProgressBar, Skeleton } from '../ui'
import { isSelfHosted } from './edition'

/** Plan + usage card at the bottom of the AppNav rail (DESIGN.md §4.6): plan, meter, "See plans". */
export function UsageCard() {
  const { data, isLoading, isError } = useEntitlements()
  if (isLoading)
    return (
      <div className="qs-usage" aria-busy="true">
        <Skeleton height={14} width="50%" />
        <Skeleton height={6} radius={999} />
      </div>
    )
  if (isError || !data) return null
  const used = data.usage.envelopes_per_month
  const limit = data.limits.envelopes_per_month
  const cloud = !isSelfHosted(data)
  const ratio = limit ? used / limit : 0
  return (
    <div className={cx('qs-usage', limit !== null && ratio >= 0.8 && 'is-near-limit')}>
      <div className="qs-usage__head">
        <span className="qs-usage__plan">{data.plan.name} plan</span>
        {data.source === 'license' && <PlanBadge plan="Licensed" locked={false} />}
        {cloud && data.plan.id === 'free' && (
          <Link to="/pricing" className="qs-usage__link">
            See plans
          </Link>
        )}
      </div>
      {limit === null ? (
        <p className="qs-usage__text">{plural(used, 'envelope')} sent this month</p>
      ) : (
        <>
          <ProgressBar value={ratio} label="Envelopes sent this month" />
          <p className="qs-usage__text">
            <span className="qs-usage__num">{used}</span> of {limit} envelopes this month
          </p>
        </>
      )}
    </div>
  )
}
