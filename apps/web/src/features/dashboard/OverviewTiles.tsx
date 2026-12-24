import type { ReactNode } from 'react'
import { useEntitlements } from '../../lib/session'
import { cx, formatDate, ProgressBar, Skeleton } from '../../ui'
import type { FilterValue } from './filters'
import { useCompletedThisMonth, useEnvelopeCount } from './queries'

/**
 * Overview metrics above the list (DESIGN.md §1.4.1–3): what needs you, what's out, what finished, how much
 * of the plan is used. Tiles that map to a list view switch to it. Local to the dashboard until the kit has
 * a MetricTile.
 */
export function OverviewTiles({ onSelect }: { onSelect: (f: FilterValue) => void }) {
  const action = useEnvelopeCount('action_required')
  const waiting = useEnvelopeCount('waiting')
  const completed = useCompletedThisMonth()
  return (
    <section className="qs-metrics" aria-label="Overview">
      <Metric
        label="Awaiting you"
        value={action.label}
        caption={action.count ? 'Needs your signature' : 'You’re all caught up'}
        emphasis={!!action.count}
        onClick={() => onSelect('action')}
      />
      <Metric label="Awaiting others" value={waiting.label} caption="Out for signature" onClick={() => onSelect('waiting')} />
      <Metric label="Completed this month" value={completed.label} caption={`Since ${formatDate(completed.since)}`} onClick={() => onSelect('completed')} />
      <QuotaMetric />
    </section>
  )
}

function Metric({
  label,
  value,
  caption,
  emphasis,
  onClick,
  children,
}: {
  label: string
  value: string | undefined
  caption: ReactNode
  emphasis?: boolean
  onClick?: () => void
  children?: ReactNode
}) {
  const body = (
    <>
      <span className="qs-metric__label">{label}</span>
      <span className={cx('qs-metric__value', emphasis && 'is-emphasis')}>
        {value === undefined ? <Skeleton width={40} height={24} /> : value}
      </span>
      <span className="qs-metric__caption">{caption}</span>
      {children}
    </>
  )
  return onClick ? (
    <button type="button" className="qs-metric is-link" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="qs-metric">{body}</div>
  )
}

function QuotaMetric() {
  const { data } = useEntitlements()
  if (!data) return <Metric label="Sent this month" value={undefined} caption={'\u00a0'} />
  const used = data.usage.envelopes_per_month
  const limit = data.limits.envelopes_per_month
  if (limit === null || limit === undefined)
    return <Metric label="Sent this month" value={used.toLocaleString('en')} caption={`No monthly limit on ${data.plan.name}`} />
  return (
    <Metric label="Sent this month" value={`${used.toLocaleString('en')} / ${limit.toLocaleString('en')}`} caption={`${data.plan.name} plan · resets ${formatDate(nextMonth())}`}>
      <span className="qs-metric__bar">
        <ProgressBar value={limit ? used / limit : 0} label={`${used} of ${limit} envelopes sent this month`} />
      </span>
    </Metric>
  )
}

function nextMonth() {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth() + 1, 1)
}
