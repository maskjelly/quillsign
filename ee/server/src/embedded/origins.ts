// Allowed framing origins for embedded signing (docs/EMBEDDING.md). Every value ends up verbatim in a
// Content-Security-Policy header, so only a strict, normalized shape is accepted:
//   https://host[:port]            exact origin
//   https://*.example.com[:port]   any subdomain (CSP wildcard; never the bare domain, never a public suffix alone)
//   http://localhost[:port], http://127.0.0.1[:port]   outside production only, for local development

export const MAX_ALLOWED_ORIGINS = 20

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const EXACT_RE = new RegExp(`^https://${HOST_LABEL}(?:\\.${HOST_LABEL})*(?::\\d{1,5})?$`)
const WILDCARD_RE = new RegExp(`^https://\\*\\.${HOST_LABEL}(?:\\.${HOST_LABEL})+(?::\\d{1,5})?$`)
const LOCAL_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/

export type OriginCheck = { ok: true; origin: string } | { ok: false; message: string }

/** Normalize one origin entry (case, trailing slash, default port) or explain why it is refused. */
export function normalizeAllowedOrigin(input: string, opts: { production: boolean }): OriginCheck {
  let s = input.trim().toLowerCase()
  if (s.endsWith('/')) s = s.slice(0, -1)
  s = s.replace(/^https:\/\/([^/]+):443$/, 'https://$1')
  if (s === '' || s === '*' || s.includes("'")) return { ok: false, message: 'Enter an origin like https://app.example.com.' }
  if (!/^[a-z0-9.:/*-]+$/.test(s)) return { ok: false, message: 'Origins contain only a scheme, a host and an optional port.' }
  if (!port(s)) return { ok: false, message: 'The port must be between 1 and 65535.' }
  if (WILDCARD_RE.test(s) || EXACT_RE.test(s)) return { ok: true, origin: s }
  if (LOCAL_RE.test(s)) {
    return opts.production ? { ok: false, message: 'Plain http is only allowed outside production.' } : { ok: true, origin: s }
  }
  if (s.startsWith('http://')) return { ok: false, message: 'Use https (plain http is allowed only for localhost during development).' }
  if (/[/?#]/.test(s.replace(/^https?:\/\//, ''))) return { ok: false, message: 'Enter an origin without a path, for example https://app.example.com.' }
  return { ok: false, message: 'Enter an origin like https://app.example.com or https://*.example.com.' }
}

function port(s: string): boolean {
  const m = /:(\d+)$/.exec(s.replace(/^https?:\/\//, ''))
  if (!m) return true
  const n = Number(m[1])
  return n >= 1 && n <= 65535
}

/** Concrete origin of the page that will frame a session (no wildcard). Normalized like allowed origins. */
export function normalizeFrameOrigin(input: string, opts: { production: boolean }): OriginCheck {
  const r = normalizeAllowedOrigin(input, opts)
  if (r.ok && r.origin.includes('*')) return { ok: false, message: 'frameOrigin must be the exact origin of your page, without wildcards.' }
  return r
}

/** CSP-style match: exact origin, or `https://*.d` matching any subdomain of d (same scheme and port). */
export function originAllowed(origin: string, allowed: readonly string[]): boolean {
  return allowed.some((a) => {
    if (a === origin) return true
    if (!a.startsWith('https://*.')) return false
    const [aHost, aPort = ''] = a.slice('https://*.'.length).split(':')
    if (!origin.startsWith('https://')) return false
    const [host = '', p = ''] = origin.slice('https://'.length).split(':')
    return p === aPort && host.endsWith(`.${aHost}`)
  })
}
