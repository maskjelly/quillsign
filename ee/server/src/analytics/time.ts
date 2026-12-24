// Time-zone calendar helpers for analytics buckets. Pure; Intl only (no tz database dependency).
// Local dates are 'YYYY-MM-DD' strings; arithmetic on them runs in UTC so DST never shifts a day.

const DAY_MS = 86_400_000
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const formatters = new Map<string, Intl.DateTimeFormat>()
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(tz, f)
  }
  return f
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false
  try {
    formatter(tz)
    return true
  } catch {
    return false
  }
}

/** Parses 'YYYY-MM-DD' into UTC midnight ms, or null when it is not a real calendar date. */
export function parseLocalDate(date: string): number | null {
  const m = DATE_RE.exec(date)
  if (!m) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : null
}

const fromUtcMs = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export function addDays(date: string, days: number): string {
  return fromUtcMs(parseLocalDate(date)! + days * DAY_MS)
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseLocalDate(b)! - parseLocalDate(a)!) / DAY_MS)
}

/** The Monday on or before `date`. */
export function weekStart(date: string): string {
  const dow = new Date(parseLocalDate(date)!).getUTCDay() // 0 = Sunday
  return addDays(date, -((dow + 6) % 7))
}

/** Wall-clock fields of instant `ms` in `tz`, re-read as if they were UTC. */
function wallClockAsUtc(ms: number, tz: string): number {
  const parts: Record<string, number> = {}
  for (const p of formatter(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') parts[p.type] = Number(p.value)
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!)
}

/** The calendar date of instant `ms` in `tz`. */
export function localDateOf(ms: number, tz: string): string {
  return fromUtcMs(wallClockAsUtc(ms, tz))
}

/**
 * The instant of local midnight starting `date` in `tz`. Where midnight is skipped by a DST jump,
 * returns the first instant of that day.
 */
export function startOfLocalDay(date: string, tz: string): number {
  const wall = parseLocalDate(date)!
  let guess = wall - (wallClockAsUtc(wall, tz) - wall)
  // Second pass corrects for an offset change between the first guess and the target.
  guess = wall - (wallClockAsUtc(guess, tz) - guess)
  // A skipped midnight lands on the previous day: move to the start of `date`.
  if (localDateOf(guess, tz) < date) guess += 3_600_000
  return guess
}
