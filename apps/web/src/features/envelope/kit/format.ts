// Date helpers not covered by ui/format.ts (DESIGN.md §7). Same en-GB style as the kit: "3 Jan".

const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const dayYearFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const longDayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

/** "3 Jan" this year, "3 Jan 2026" otherwise (absolute, for header meta lines). */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return d.getFullYear() === new Date().getFullYear() ? dayFmt.format(d) : dayYearFmt.format(d)
}

/** "Sunday 3 January 2027", for timeline day headings. */
export const longDay = (iso: string) => longDayFmt.format(new Date(iso))

/** Local calendar day key, for grouping timelines by day. */
export const dayKey = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}
