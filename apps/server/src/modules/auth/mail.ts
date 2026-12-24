import type { Config } from '../../platform/config'
import type { MailMessage } from '../../platform/mail/index'

// Account emails (password reset, verify email). Layout and wording per DESIGN.md §5.13.
// If notifications (#7) ships a shared email layout, render through it instead; links stay in meta.links.

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

interface AccountMail {
  headline: string
  intro: string
  button: string
  url: string
  footer: string
}

function render(m: AccountMail): { html: string; text: string } {
  const font = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(m.headline)}</title></head>
<body style="margin:0;padding:0;background:#f5f2ec;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f2ec;padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="padding:0 0 16px 0;font-family:Georgia,serif;font-size:22px;color:#1c2f8f;">Quillsign</td></tr>
<tr><td style="background:#ffffff;border:1px solid #ddd7ca;border-radius:12px;padding:32px;font-family:${font};font-size:15px;line-height:1.5;color:#1d1c1a;">
<h1 style="margin:0 0 16px 0;font-family:'Instrument Serif',Georgia,serif;font-weight:400;font-size:26px;line-height:1.2;color:#1d1c1a;">${esc(m.headline)}</h1>
<p style="margin:0 0 24px 0;">${esc(m.intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#1c2f8f;border-radius:8px;">
<a href="${esc(m.url)}" style="display:inline-block;height:44px;line-height:44px;padding:0 24px;font-family:${font};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${esc(m.button)}</a>
</td></tr></table>
<p style="margin:16px 0 0 0;font-size:13px;color:#62615d;word-break:break-all;">Or open this link: <a href="${esc(m.url)}" style="color:#1c2f8f;">${esc(m.url)}</a></p>
</td></tr>
<tr><td style="padding:16px 4px 0 4px;font-family:${font};font-size:13px;line-height:1.5;color:#62615d;">${esc(m.footer)}<br>Secured by Quillsign</td></tr>
</table>
</td></tr>
</table>
</body></html>`
  const text = `${m.headline}\n\n${m.intro}\n\n${m.button}: ${m.url}\n\n${m.footer}\nSecured by Quillsign\n`
  return { html, text }
}

export function passwordResetMail(config: Config, to: { userId: string; email: string; name: string }, token: string): MailMessage {
  const url = `${config.appUrl}/reset?token=${encodeURIComponent(token)}`
  const { html, text } = render({
    headline: 'Reset your Quillsign password',
    intro: `Hi ${to.name}, someone asked to reset the password for this Quillsign account. The link works once and expires in 1 hour.`,
    button: 'Reset password',
    url,
    footer: "You got this email because a password reset was requested for your account. If it wasn't you, ignore it: your password stays the same.",
  })
  return {
    to: to.email,
    subject: 'Reset your Quillsign password',
    html,
    text,
    meta: { kind: 'password_reset', userId: to.userId, links: { reset: url } },
  }
}

export function verifyEmailMail(config: Config, to: { userId: string; email: string; name: string }, token: string): MailMessage {
  const url = `${config.appUrl}/verify-email?token=${encodeURIComponent(token)}`
  const { html, text } = render({
    headline: 'Confirm your email',
    intro: `Hi ${to.name}, confirm that ${to.email} is your email address so you can send documents for signature. The link expires in 7 days.`,
    button: 'Confirm email',
    url,
    footer: "You got this email because this address was used to create a Quillsign account. If it wasn't you, ignore it.",
  })
  return {
    to: to.email,
    subject: 'Confirm your email',
    html,
    text,
    meta: { kind: 'verify_email', userId: to.userId, links: { verify: url } },
  }
}
