import type { AnalyticsInterval, AnalyticsReportQuery, LocalDate } from '@quillsign/core'

// Range state for the analytics page, kept in the URL (?range=30d&interval=day&tz=…, custom adds from/to).

export type RangePreset = '7d' | '30d' | '90d' | 'custom'
export const PRESETS: { value: RangePreset; label: string; days?: number }[] = [
  { value: '7d', label: '7 days', days: 7 },
  { value: '30d', label: '30 days', days: 30 },
  { value: '90d', label: '90 days', days: 90 },
  { value: 'custom', label: 'Custom' },
]
export const DEFAULT_PRESET: RangePreset = '30d'
/** The server's limits (decision ee:analytics-api): ranges up to 366 days, daily buckets up to 92 days. */
export const MAX_RANGE_DAYS = 366
export const MAX_DAILY_DAYS = 92

const DAY_MS = 86_400_000
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Today's calendar date in `tz`, YYYY-MM-DD. */
export function todayIn(tz: string, now: Date = new Date()): LocalDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

const toUtc = (d: LocalDate) => Date.parse(`${d}T00:00:00Z`)
export const isLocalDate = (d: string | null | undefined): d is LocalDate => !!d && ISO_DATE.test(d) && !Number.isNaN(toUtc(d))
export const addDays = (d: LocalDate, n: number): LocalDate => new Date(toUtc(d) + n * DAY_MS).toISOString().slice(0, 10)
/** Inclusive number of days from `from` to `to`. */
export const daysBetween = (from: LocalDate, to: LocalDate) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS) + 1

export interface RangeState {
  preset: RangePreset
  from: LocalDate
  to: LocalDate
  tz: string
  interval: AnalyticsInterval
  /** Why a custom range can't be requested yet (shown under the date inputs); null when valid. */
  error: string | null
}

/** Read the range from URL params, falling back to the defaults; never throws. */
export function readRange(params: URLSearchParams, now: Date = new Date()): RangeState {
  const tzParam = params.get('tz')
  const tz = tzParam && isValidTimeZone(tzParam) ? tzParam : browserTimeZone()
  const today = todayIn(tz, now)
  const presetParam = params.get('range') as RangePreset | null
  const preset = PRESETS.some((p) => p.value === presetParam) ? presetParam! : DEFAULT_PRESET

  let from: LocalDate
  let to: LocalDate
  let error: string | null = null
  if (preset === 'custom') {
    const f = params.get('from')
    const t = params.get('to')
    to = isLocalDate(t) ? t : today
    from = isLocalDate(f) ? f : addDays(to, -29)
    if (to > today) error = 'The end date can’t be in the future.'
    else if (from > to) error = 'The start date must be on or before the end date.'
    else if (daysBetween(from, to) > MAX_RANGE_DAYS) error = `Choose a range of ${MAX_RANGE_DAYS} days or less.`
  } else {
    const days = PRESETS.find((p) => p.value === preset)!.days!
    to = today
    from = addDays(today, -(days - 1))
  }

  const span = error ? 0 : daysBetween(from, to)
  const intervalParam = params.get('interval')
  let interval: AnalyticsInterval = intervalParam === 'week' || intervalParam === 'day' ? intervalParam : span > MAX_DAILY_DAYS ? 'week' : 'day'
  if (interval === 'day' && span > MAX_DAILY_DAYS) interval = 'week'
  return { preset, from, to, tz, interval, error }
}

export const toQuery = (r: RangeState): AnalyticsReportQuery => ({ from: r.from, to: r.to, tz: r.tz, interval: r.interval })

/** Time zones for the picker: the browser's first, then UTC, then the rest alphabetically. */
export function timeZoneOptions(current: string): { value: string; label: string }[] {
  const browser = browserTimeZone()
  let all: string[] = []
  try {
    all = Intl.supportedValuesOf('timeZone')
  } catch {
    all = []
  }
  const head = [...new Set([browser, 'UTC', current])]
  return [
    ...head.map((z) => ({ value: z, label: z === browser ? `${z.replace(/_/g, ' ')} (this device)` : z.replace(/_/g, ' ') })),
    ...all.filter((z) => !head.includes(z)).map((z) => ({ value: z, label: z.replace(/_/g, ' ') })),
  ]
}
