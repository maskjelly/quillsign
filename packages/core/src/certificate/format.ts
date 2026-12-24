// Formatting helpers for the certificate (and any UI that wants the same wording).

/** ISO 8601 UTC to the second with Z, e.g. 2027-01-03T16:40:12Z. Invalid input is returned unchanged. */
export function isoUtc(value: string | Date | null | undefined): string {
  if (value == null) return '—'
  const d = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** "Jan 3, 2027, 8:40 AM PST" in the given IANA zone; null when the zone is unknown. */
export function localTime(value: string | Date, timeZone: string): string | null {
  const d = typeof value === 'string' ? new Date(value) : value
  try {
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short',
    }).format(d)
  } catch {
    return null
  }
}

const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
]
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
]

/** "Safari on iOS"-style summary of a user agent string (certificate "user agent summary"). */
export function summarizeUserAgent(ua: string | null | undefined): string {
  if (!ua || !ua.trim()) return 'Unknown device'
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1]
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1]
  if (browser && os) return `${browser} on ${os}`
  if (browser || os) return (browser ?? os)!
  const trimmed = ua.trim()
  return trimmed.length > 60 ? `${trimmed.slice(0, 57)}…` : trimmed
}

/** Split a hash into fixed-width lines (DESIGN §5.12: 32 hex chars per line, two lines per SHA-256). */
export function hashLines(hash: string, width = 32): string[] {
  const out: string[] = []
  for (let i = 0; i < hash.length; i += width) out.push(hash.slice(i, i + width))
  return out.length ? out : ['—']
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}
