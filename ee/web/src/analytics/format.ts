import type { AnalyticsInterval, LocalDate } from '@quillsign/core'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Human-readable duration, two largest units: "1 d 4 h", "3 h 12 min", "45 min", "< 1 min"; "—" for null. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < MINUTE) return '< 1 min'
  const d = Math.floor(ms / DAY)
  const h = Math.floor((ms % DAY) / HOUR)
  const m = Math.floor((ms % HOUR) / MINUTE)
  if (d > 0) return h > 0 ? `${d} d ${h} h` : `${d} d`
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`
  return `${m} min`
}

/** 0.6667 -> "66.7%"; whole numbers drop the decimal ("100%"); null -> "—". */
export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return '—'
  const pct = Math.round(rate * 1000) / 10
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(1)}%`
}

export const formatCount = (n: number) => n.toLocaleString('en')

// Bucket dates are calendar dates in the report's zone, so format them as UTC dates (no shifting).
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' })
const asDate = (d: LocalDate) => new Date(`${d}T00:00:00Z`)

/** Axis tick: "3 Jan". */
export const formatTick = (d: LocalDate) => dayMonth.format(asDate(d))
/** "3 Jan 2027". */
export const formatLocalDate = (d: LocalDate) => dayMonthYear.format(asDate(d))
/** Tooltip / table heading for a bucket: "Mon 3 Jan 2027" or "Week of 3 Jan 2027". */
export function formatBucket(d: LocalDate, interval: AnalyticsInterval): string {
  return interval === 'week' ? `Week of ${formatLocalDate(d)}` : `${weekday.format(asDate(d))} ${formatLocalDate(d)}`
}
/** "1 Dec – 30 Dec 2026" (year once when both dates share it). */
export function formatRange(from: LocalDate, to: LocalDate): string {
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${sameYear ? formatTick(from) : formatLocalDate(from)} – ${formatLocalDate(to)}`
}
