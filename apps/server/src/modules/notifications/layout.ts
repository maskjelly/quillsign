import type { Branding } from '@quillsign/core'

// Transactional email layout (DESIGN.md §5.13). Table-based HTML that survives mail clients, plus a
// plain-text twin. No tracking pixels, no remote images except a brand logo.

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

const INK = '#1c2f8f'
const PAPER = '#f5f2ec'
const LINE = '#ddd7ca'
const MUTED = '#62615d'
const TEXT = '#1d1c1a'
const BODY_FONT = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
const DISPLAY_FONT = "'Instrument Serif', Georgia, 'Times New Roman', serif"

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

function safeAccent(branding: Branding | null | undefined): string {
  const c = branding?.accentColor
  return c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : INK
}

function safeLogo(branding: Branding | null | undefined): string | null {
  const url = branding?.logoUrl
  return url && /^https?:\/\//.test(url) ? url : null
}

export function renderEmail(content: EmailContent): { html: string; text: string } {
  const accent = safeAccent(content.branding)
  const logo = safeLogo(content.branding)
  const p = (s: string) => `<p style="margin:0 0 16px;font:15px/1.5 ${BODY_FONT};color:${TEXT}">${escapeHtml(s)}</p>`

  const quote = content.quote?.text
    ? `<p style="margin:0 0 6px;font:13px/1.4 ${BODY_FONT};color:${MUTED}">${escapeHtml(content.quote.author)} wrote:</p>
<div style="margin:0 0 20px;padding:2px 0 2px 14px;border-left:3px solid ${LINE};font:15px/1.5 ${BODY_FONT};color:${TEXT};white-space:pre-wrap">${escapeHtml(content.quote.text)}</div>`
    : ''

  const button = content.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 12px"><tr>
<td style="border-radius:8px;background:${accent}" bgcolor="${accent}">
<a href="${escapeHtml(content.button.url)}" style="display:inline-block;padding:0 22px;line-height:44px;height:44px;font:600 15px/44px ${BODY_FONT};color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(content.button.label)}</a>
</td></tr></table>
<p style="margin:0 0 8px;font:13px/1.4 ${BODY_FONT};color:${MUTED};word-break:break-all">Or open this link: <a href="${escapeHtml(content.button.url)}" style="color:${accent}">${escapeHtml(content.button.url)}</a></p>`
    : ''

  const brandMark = logo
    ? `<img src="${escapeHtml(logo)}" alt="" height="40" style="max-height:40px;border:0;display:block">`
    : `<span style="font:24px/1 ${DISPLAY_FONT};color:${TEXT}">Quillsign</span>`

  const footer = [...content.footer, 'Secured by Quillsign']
    .map((l) => `<p style="margin:0 0 6px;font:13px/1.4 ${BODY_FONT};color:${MUTED}">${escapeHtml(l)}</p>`)
    .join('')

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">
<title>${escapeHtml(content.headline)}</title></head>
<body style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(content.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAPER}" bgcolor="${PAPER}"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px">
<tr><td style="padding:0 0 16px">${brandMark}</td></tr>
<tr><td style="background:#ffffff;border:1px solid ${LINE};border-radius:12px;padding:32px" bgcolor="#ffffff">
<h1 style="margin:0 0 16px;font:400 26px/1.2 ${DISPLAY_FONT};color:${TEXT}">${escapeHtml(content.headline)}</h1>
${content.paragraphs.map(p).join('\n')}
${quote}
${button}
</td></tr>
<tr><td style="padding:16px 4px 0">${footer}</td></tr>
</table></td></tr></table></body></html>`

  const text = [
    content.headline,
    '',
    ...content.paragraphs.flatMap((s) => [s, '']),
    ...(content.quote?.text ? [`${content.quote.author} wrote:`, ...content.quote.text.split('\n').map((l) => `> ${l}`), ''] : []),
    ...(content.button ? [`${content.button.label}: ${content.button.url}`, ''] : []),
    '--',
    ...content.footer,
    'Secured by Quillsign',
  ].join('\n')

  return { html, text }
}
