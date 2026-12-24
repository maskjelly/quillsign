import type { AnalyticsReport } from '@quillsign/core'
import type { ReactNode } from 'react'
import { Card, Skeleton } from '../web'
import { formatCount, formatDuration, formatRate } from './format'

interface Tile {
  key: string
  label: string
  value: string
  detail: ReactNode
}

function tilesOf(r: AnalyticsReport | undefined): Tile[] {
  const c = r?.cohort
  const ttc = r?.timeToComplete
  const ttv = r?.timeToFirstView
  return [
    {
      key: 'sent',
      label: 'Sent',
      value: c ? formatCount(c.sent) : '—',
      detail: c ? (c.pending ? `${formatCount(c.pending)} still out for signature` : 'None still out for signature') : 'Envelopes sent',
    },
    {
      key: 'completed',
      label: 'Completed',
      value: r ? formatCount(r.totals.completed) : '—',
      detail: r ? `${formatCount(r.totals.declined)} declined · ${formatCount(r.totals.expired)} expired` : 'Envelopes completed',
    },
    {
      key: 'rate',
      label: 'Completion rate',
      value: formatRate(c?.completionRate),
      detail: c ? (c.sent ? `${formatCount(c.completed)} of ${formatCount(c.sent)} sent this period` : 'Nothing sent this period') : 'Of envelopes sent',
    },
    {
      key: 'ttc',
      label: 'Time to complete',
      value: formatDuration(ttc?.medianMs),
      detail: ttc?.count ? `Median · 90% within ${formatDuration(ttc.p90Ms)}` : 'Median, sent to completed',
    },
    {
      key: 'ttv',
      label: 'Time to first view',
      value: formatDuration(ttv?.medianMs),
      detail: ttv?.count ? `Median · 90% within ${formatDuration(ttv.p90Ms)}` : 'Median, sent to first opened',
    },
  ]
}

/** Five stat tiles (label · value · one muted detail line). Values use proportional figures at display size. */
export function KpiTiles({ report, loading }: { report: AnalyticsReport | undefined; loading: boolean }) {
  return (
    <Card padding="none" className="qs-an-kpicard">
      <dl className="qs-an-kpis">
      {tilesOf(report).map((t) => (
        <div key={t.key} className="qs-an-kpi">
          <dt className="qs-an-kpi__label">{t.label}</dt>
          <dd className="qs-an-kpi__value">{loading ? <Skeleton width="55%" height={28} radius={6} /> : t.value}</dd>
          <dd className="qs-an-kpi__detail">{loading ? <Skeleton width="80%" height={12} /> : t.detail}</dd>
        </div>
      ))}
      </dl>
    </Card>
  )
}
