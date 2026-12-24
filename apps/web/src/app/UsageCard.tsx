import { Link } from 'react-router'
import { useEntitlements } from '../lib/session'
import { PlanBadge, plural, ProgressBar, Skeleton } from '../ui'
import { isSelfHosted } from './edition'

/** Plan + usage card at the bottom of the AppNav rail (DESIGN.md §4.6). */
export function UsageCard() {
  const { data, isLoading, isError } = useEntitlements()
  if (isLoading) return <div className="qs-usage"><Skeleton height={44} radius={8} /></div>
  if (isError || !data) return null
  const used = data.usage.envelopes_per_month
  const limit = data.limits.envelopes_per_month
  const cloud = !isSelfHosted(data)
  return (
    <div className="qs-usage">
      <div className="qs-usage__plan">
        <span>{data.plan.name}</span>
        {data.source === 'license' && <PlanBadge plan="Licensed" locked={false} />}
      </div>
      {limit === null ? (
        <p className="qs-usage__text">{plural(used, 'envelope')} sent this month</p>
      ) : (
        <>
          <p className="qs-usage__text">
            {used} of {limit} envelopes this month
          </p>
          <ProgressBar value={limit ? used / limit : 0} label="Envelopes sent this month" />
        </>
      )}
      {cloud && data.plan.id === 'free' && (
        <Link to="/pricing" className="qs-usage__link">
          See plans
        </Link>
      )}
    </div>
  )
}
