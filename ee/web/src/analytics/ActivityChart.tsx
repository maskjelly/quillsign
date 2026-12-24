import type { AnalyticsBucket, AnalyticsInterval } from '@quillsign/core'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { cx, Table, type Column } from '../web'
import { countTicks, formatTickValue, xLabelIndexes } from './chartScale'
import { formatBucket, formatCount, formatTick } from './format'

// Activity over time (decision ee:analytics-api `series`): two lines, Sent and Completed, in the accent and
// success tokens (a pair that passes the CVD checks). Declined / voided / expired are small, so they ride in
// the tooltip and the table view instead of three more near-identical red/amber/gray lines.

type CountKey = 'sent' | 'completed' | 'declined' | 'voided' | 'expired'
export const LINES: { key: CountKey; label: string; tone: string }[] = [
  { key: 'sent', label: 'Sent', tone: 'sent' },
  { key: 'completed', label: 'Completed', tone: 'completed' },
]
const OTHERS: { key: CountKey; label: string }[] = [
  { key: 'declined', label: 'Declined' },
  { key: 'voided', label: 'Voided' },
  { key: 'expired', label: 'Expired' },
]
const ALL = [...LINES, ...OTHERS]

const HEIGHT = 248
const PAD_TOP = 12
const PAD_BOTTOM = 28
const PAD_RIGHT = 12
const CHAR_W = 7.2 // caption digits at 12px

export const describeBucket = (b: AnalyticsBucket, interval: AnalyticsInterval) =>
  `${formatBucket(b.start, interval)}: ${ALL.map((s) => `${formatCount(b[s.key])} ${s.label.toLowerCase()}`).join(', ')}`

export function ActivityChart({ series, interval, label }: { series: AnalyticsBucket[]; interval: AnalyticsInterval; label: string }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState<number | null>(null)
  const [announce, setAnnounce] = useState('')
  const hintId = useId()
  const fillId = `${useId().replace(/:/g, '')}-fill`

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => setActive(null), [series])

  const n = series.length
  const max = Math.max(0, ...series.flatMap((b) => LINES.map((s) => b[s.key])))
  const ticks = countTicks(max)
  const top = ticks[ticks.length - 1]!
  const left = Math.max(28, 10 + CHAR_W * formatTickValue(top).length)
  const plotW = Math.max(0, width - left - PAD_RIGHT)
  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM
  const xOf = (i: number) => (n <= 1 ? left + plotW / 2 : left + (i * plotW) / (n - 1))
  const yOf = (v: number) => PAD_TOP + plotH - (v / top) * plotH
  const labels = xLabelIndexes(n, plotW)
  const showMarkers = n <= 1 || plotW / Math.max(1, n - 1) >= 24

  const indexAt = (clientX: number) => {
    const r = wrapRef.current?.getBoundingClientRect()
    if (!r || n === 0) return null
    if (n === 1) return 0
    const i = Math.round(((clientX - r.left - left) / plotW) * (n - 1))
    return Math.min(n - 1, Math.max(0, i))
  }
  const onPointer = (e: PointerEvent) => setActive(indexAt(e.clientX))
  const move = (i: number) => {
    setActive(i)
    setAnnounce(describeBucket(series[i]!, interval))
  }
  const onKey = (e: KeyboardEvent) => {
    if (n === 0) return
    const cur = active ?? n - 1
    const next =
      e.key === 'ArrowRight' ? Math.min(n - 1, cur + 1)
      : e.key === 'ArrowLeft' ? Math.max(0, cur - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? n - 1
      : e.key === 'Escape' ? null
      : undefined
    if (next === undefined) return
    e.preventDefault()
    if (next === null) setActive(null)
    else move(next)
  }

  const bucket = active !== null ? series[active] : undefined
  const flip = active !== null && xOf(active) > width - 200

  return (
    <div
      ref={wrapRef}
      className="qs-an-chart"
      role="group"
      tabIndex={0}
      aria-label={label}
      aria-describedby={hintId}
      onKeyDown={onKey}
      onFocus={() => active === null && n > 0 && move(n - 1)}
      onBlur={() => setActive(null)}
      onPointerMove={onPointer}
      onPointerLeave={() => setActive(null)}
    >
      <span id={hintId} className="qs-visually-hidden">
        Use the left and right arrow keys to read each {interval === 'week' ? 'week' : 'day'}. Switch to the table view for every value.
      </span>
      {width > 0 && (
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true" className="qs-an-chart__svg">
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className="qs-an-chart__fill-top" />
              <stop offset="100%" className="qs-an-chart__fill-bottom" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={left + plotW} y1={yOf(t)} y2={yOf(t)} className={cx('qs-an-chart__grid', t === 0 && 'is-base')} />
              <text x={left - 8} y={yOf(t)} dy="0.32em" textAnchor="end" className="qs-an-chart__tick">
                {formatTickValue(t)}
              </text>
            </g>
          ))}
          {labels.map((i) => (
            <text
              key={i}
              x={xOf(i)}
              y={HEIGHT - 8}
              textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'}
              className="qs-an-chart__tick"
            >
              {formatTick(series[i]!.start)}
            </text>
          ))}
          {n > 1 && (
            <path
              d={`${series.map((b, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(b.sent).toFixed(1)}`).join('')}L${xOf(n - 1).toFixed(1)},${yOf(0).toFixed(1)}L${xOf(0).toFixed(1)},${yOf(0).toFixed(1)}Z`}
              fill={`url(#${fillId})`}
              className="qs-an-chart__area"
            />
          )}
          {active !== null && <line x1={xOf(active)} x2={xOf(active)} y1={PAD_TOP} y2={PAD_TOP + plotH} className="qs-an-chart__cross" />}
          {LINES.map((s) => (
            <g key={s.key} className={`qs-an-chart__series is-${s.tone}`}>
              {n > 1 && (
                <path d={series.map((b, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(b[s.key]).toFixed(1)}`).join('')} className="qs-an-chart__line" />
              )}
              {series.map((b, i) =>
                showMarkers || i === n - 1 || i === active ? (
                  <circle key={i} cx={xOf(i)} cy={yOf(b[s.key])} r={i === active ? 5 : 4} className="qs-an-chart__dot" />
                ) : null,
              )}
            </g>
          ))}
        </svg>
      )}
      {bucket && (
        <div className={cx('qs-an-tip', flip && 'is-flipped')} style={{ left: xOf(active!) + (flip ? -12 : 12) }} aria-hidden="true">
          <p className="qs-an-tip__title">{formatBucket(bucket.start, interval)}</p>
          <ul className="qs-an-tip__rows">
            {LINES.map((s) => (
              <li key={s.key}>
                <span className={`qs-an-key is-${s.tone}`} />
                <strong>{formatCount(bucket[s.key])}</strong> {s.label}
              </li>
            ))}
          </ul>
          <ul className="qs-an-tip__rows is-minor">
            {OTHERS.map((s) => (
              <li key={s.key}>
                <strong>{formatCount(bucket[s.key])}</strong> {s.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      <span className="qs-visually-hidden" aria-live="polite">
        {announce}
      </span>
    </div>
  )
}

export function ActivityTable({ series, interval }: { series: AnalyticsBucket[]; interval: AnalyticsInterval }) {
  const columns: Column<AnalyticsBucket>[] = [
    { key: 'start', header: interval === 'week' ? 'Week of' : 'Day', cell: (b) => formatBucket(b.start, interval), mobile: 'primary' },
    ...ALL.map<Column<AnalyticsBucket>>((s) => ({
      key: s.key,
      header: s.label,
      align: 'end',
      cell: (b) => (
        <span className="qs-an-num">
          <span className="qs-an-mlabel">{s.label} </span>
          {formatCount(b[s.key])}
        </span>
      ),
    })),
  ]
  return (
    <div className="qs-an-tablewrap">
      <Table caption={`Envelope activity per ${interval}`} columns={columns} rows={series} rowKey={(b) => b.start} />
    </div>
  )
}
