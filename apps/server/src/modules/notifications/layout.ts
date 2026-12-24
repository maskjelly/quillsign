import type { Branding } from '@quillsign/core'

// Transactional email layout (DESIGN.md v2 §5.14). Every Quillsign email renders through this file: envelope
// notifications (notify.ts), retention warnings, account mail (auth/mail.ts) and ee mails via plugin-api.
// Table-based HTML with inline styles that survives mail clients, a dark-mode <style> layer for clients that
// honour prefers-color-scheme, and a plain-text twin. No tracking pixels, no remote images except a brand logo.

/** v2 email palette and type. The one place email colours live (light values; DARK is the override layer). */
export const EMAIL_THEME = {
  font: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  bg: '#f7f8fa',
  surface: '#ffffff',
  border: '#dfe3e9',
  quoteBorder: '#c6ccd6',
  text: '#0d1526',
  muted: '#4f5a6d',
  accent: '#2456e6',
  onAccent: '#ffffff',
  cardWidth: 560,
  cardRadius: 8,
  buttonRadius: 6,
  buttonHeight: 44,
  markRadius: 5, // DESIGN.md §2: radius 7 at 32px, scaled to the 24px mark
} as const

const DARK = {
  bg: '#0a0e15',
  surface: '#121822',
  border: '#232b38',
  quoteBg: '#0a0e15',
  quoteBorder: '#313a49',
  text: '#e9edf4',
  muted: '#9ba5b6',
  link: '#7aa0ff',
} as const

export interface EmailContent {
  /** Hidden inbox preview line. */
  preheader: string
  headline: string
  paragraphs: string[]
  /** Sender message, quoted with the sender's name above it. */
  quote?: { author: string; text: string } | null
  button?: { label: string; url: string } | null
  /** Small muted lines in the footer (why you got this, forwarding warning). */
  footer: string[]
  branding?: Branding | null
}

const T = EMAIL_THEME
const MIN_CONTRAST_ON_WHITE = 4.5

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

function contrastWithWhite(hex: string): number {
  const lin = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
  return 1.05 / (l + 0.05)
}

/** Brand accent if it is a plain hex colour that keeps white button text readable (DESIGN.md §6), else default. */
function safeAccent(branding: Branding | null | undefined): string {
  const c = branding?.accentColor
  if (!c || !/^#[0-9a-fA-F]{6}$/.test(c)) return T.accent
  const hex = c.toLowerCase()
  return contrastWithWhite(hex) >= MIN_CONTRAST_ON_WHITE ? hex : T.accent
}

/** White label (ee 'white_label', task #166): no Quillsign mark, wordmark or "Secured by Quillsign". */
export function isWhiteLabel(branding: Branding | null | undefined): boolean {
  return branding?.whiteLabel === true
}

/** Footer attribution line; omitted for white-label workspaces. */
function attribution(branding: Branding | null | undefined): string[] {
  return isWhiteLabel(branding) ? [] : ['Secured by Quillsign']
}

function safeLogo(branding: Branding | null | undefined): string | null {
  const url = branding?.logoUrl
  return url && /^https?:\/\//.test(url) ? url : null
}

// Clients that honour <style> (Apple Mail, iOS, Outlook.com via [data-ogsc], some Android) get a real dark
// palette; clients that don't keep the light inline styles, which Gmail/Outlook auto-invert safely.
function darkStyles(): string {
  const rules = (p: string) => `${p}.qs-bg{background:${DARK.bg}!important}
${p}.qs-card{background:${DARK.surface}!important;border-color:${DARK.border}!important}
${p}.qs-text{color:${DARK.text}!important}
${p}.qs-muted{color:${DARK.muted}!important}
${p}.qs-quote{background:${DARK.quoteBg}!important;border-left-color:${DARK.quoteBorder}!important}
${p}.qs-rule{border-top-color:${DARK.border}!important}
${p}.qs-link{color:${DARK.link}!important}
${p}.qs-logo{background:#ffffff!important;border-radius:6px!important;padding:6px!important}`
  return `<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){
${rules('')}
}
${rules('[data-ogsc] ')}
@media only screen and (max-width:600px){.qs-outer{padding:20px 8px!important}.qs-card{padding:20px!important}}
</style>`
}

/** Header above the card: brand logo, else (white label) the workspace name, else the Quillsign mark + wordmark. */
function brandHeader(accent: string, logo: string | null, branding: Branding | null | undefined): string {
  const whiteLabel = isWhiteLabel(branding)
  const name = whiteLabel ? branding?.name?.trim() || '' : ''
  if (logo) {
    return `<img src="${escapeHtml(logo)}" class="qs-logo" alt="${escapeHtml(name)}" height="40" style="max-height:40px;height:40px;width:auto;border:0;outline:none;display:block">`
  }
  if (whiteLabel) {
    return name
      ? `<p class="qs-text" style="margin:0;font-family:${T.font};font-size:17px;line-height:24px;font-weight:600;letter-spacing:-0.34px;color:${T.text}">${escapeHtml(name)}</p>`
      : ''
  }
  // 24px mark: accent tile with the signature stroke. Clients that strip inline SVG (Gmail) still show the tile.
  const mark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="24" height="24" style="display:block"><path d="M7 21c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="24" height="24" bgcolor="${accent}" style="width:24px;height:24px;background:${accent};border-radius:${T.markRadius}px;line-height:0;font-size:0">${mark}</td>
<td class="qs-text" style="padding-left:8px;font-family:${T.font};font-size:17px;line-height:24px;font-weight:600;letter-spacing:-0.34px;color:${T.text}">Quillsign</td>
</tr></table>`
}

/** HTML part only. Use renderEmail() unless the caller keeps its own plain-text wording (auth/mail.ts). */
export function renderEmailHtml(content: EmailContent): string {
  const accent = safeAccent(content.branding)
  const logo = safeLogo(content.branding)
  const header = brandHeader(accent, logo, content.branding)
  const base = `font-family:${T.font};-webkit-text-size-adjust:100%`
  const p = (s: string) =>
    `<p class="qs-text" style="margin:0 0 16px;${base};font-size:15px;line-height:1.6;color:${T.text}">${escapeHtml(s)}</p>`

  const quote = content.quote?.text
    ? `<p class="qs-text" style="margin:8px 0 8px;${base};font-size:13px;line-height:1.45;font-weight:600;color:${T.text}">${escapeHtml(content.quote.author)} wrote:</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr>
<td class="qs-quote qs-text" bgcolor="${T.bg}" style="padding:12px 16px;background:${T.bg};border-left:2px solid ${T.quoteBorder};${base};font-size:15px;line-height:1.6;color:${T.text};white-space:pre-wrap">${escapeHtml(content.quote.text)}</td>
</tr></table>`
    : ''

  const button = content.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px"><tr>
<td height="${T.buttonHeight}" bgcolor="${accent}" style="height:${T.buttonHeight}px;border-radius:${T.buttonRadius}px;background:${accent}">
<a href="${escapeHtml(content.button.url)}" style="display:inline-block;padding:0 24px;height:${T.buttonHeight}px;line-height:${T.buttonHeight}px;${base};font-size:15px;font-weight:600;color:${T.onAccent};text-decoration:none;border-radius:${T.buttonRadius}px">${escapeHtml(content.button.label)}</a>
</td></tr></table>
<p class="qs-muted" style="margin:0 0 8px;${base};font-size:13px;line-height:1.45;color:${T.muted};word-break:break-all">Or open this link: <a class="qs-link" href="${escapeHtml(content.button.url)}" style="color:${accent};text-decoration:underline">${escapeHtml(content.button.url)}</a></p>`
    : ''

  const footer = [...content.footer, ...attribution(content.branding)]
    .map((l) => `<p class="qs-muted" style="margin:0 0 6px;${base};font-size:13px;line-height:1.45;color:${T.muted}">${escapeHtml(l)}</p>`)
    .join('\n')

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(content.headline)}</title>
${darkStyles()}
</head>
<body class="qs-bg" style="margin:0;padding:0;background:${T.bg};word-spacing:normal">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(content.preheader)}${'&#8204;&nbsp;'.repeat(40)}</div>
<table class="qs-bg" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${T.bg}" style="background:${T.bg}"><tr>
<td class="qs-outer" align="center" style="padding:32px 12px">
<table role="presentation" width="${T.cardWidth}" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:${T.cardWidth}px">
${header ? `<tr><td align="left" style="padding:0 0 20px">${header}</td></tr>` : ''}
<tr><td class="qs-card" bgcolor="${T.surface}" style="background:${T.surface};border:1px solid ${T.border};border-radius:${T.cardRadius}px;padding:32px">
<h1 class="qs-text" style="margin:0 0 16px;${base};font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-0.3px;color:${T.text}">${escapeHtml(content.headline)}</h1>
${content.paragraphs.map(p).join('\n')}
${quote}
${button}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0"><tr><td class="qs-rule" style="border-top:1px solid ${T.border};padding:20px 0 0;font-size:0;line-height:0">&nbsp;</td></tr></table>
${footer}
</td></tr>
</table></td></tr></table></body></html>`
}

/** Plain-text twin (unchanged wording from v1). */
export function renderEmailText(content: EmailContent): string {
  return [
    content.headline,
    '',
    ...content.paragraphs.flatMap((s) => [s, '']),
    ...(content.quote?.text ? [`${content.quote.author} wrote:`, ...content.quote.text.split('\n').map((l) => `> ${l}`), ''] : []),
    ...(content.button ? [`${content.button.label}: ${content.button.url}`, ''] : []),
    '--',
    ...content.footer,
    ...attribution(content.branding),
  ].join('\n')
}

export function renderEmail(content: EmailContent): { html: string; text: string } {
  return { html: renderEmailHtml(content), text: renderEmailText(content) }
}
