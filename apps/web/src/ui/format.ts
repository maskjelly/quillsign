// Date and number formatting per DESIGN.md §7 (relative in lists, absolute in details, ISO UTC in evidence).

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** "Just now", "5 min ago", "2h ago", "Yesterday", "3 Jan", "3 Jan 2025". */
export function formatRelative(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const diff = now.getTime() - d.getTime()
  if (diff >= 0 && diff < MINUTE) return 'Just now'
  if (diff >= 0 && diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`
  if (diff >= 0 && startOfDay(d) === startOfDay(now)) return `${Math.floor(diff / HOUR)}h ago`
  if (startOfDay(now) - startOfDay(d) === DAY) return 'Yesterday'
  return d.getFullYear() === now.getFullYear() ? dayMonth.format(d) : dayMonthYear.format(d)
}

/** "3 Jan 2027, 14:05" in the viewer's time zone. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${dayMonthYear.format(d)}, ${time.format(d)}`
}

/** "14:05" in the viewer's time zone (rows already grouped under a day heading). */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : time.format(d)
}

/** "3 Jan 2027" */
export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return ''
  const d = typeof iso === 'string' ? new Date(iso) : iso
  return Number.isNaN(d.getTime()) ? '' : dayMonthYear.format(d)
}

/** ISO 8601 UTC with seconds, for evidence views: "2027-01-03 14:05:09 UTC". */
export function formatDateTimeUtc(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

/** plural(1, 'field') -> "1 field"; plural(2, 'field') -> "2 fields". */
export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n.toLocaleString('en')} ${n === 1 ? singular : pluralForm}`
}
