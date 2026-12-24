import type { Config } from '../../platform/config'
import type { MailMessage } from '../../platform/mail/index'
import { renderEmailHtml } from '../notifications/layout'

// Account emails (password reset, verify email). Wording per DESIGN.md §5.14; HTML renders through the shared
// v2 email layout (notifications/layout.ts). The plain-text part keeps its own wording. Links stay in meta.links.

interface AccountMail {
  headline: string
  intro: string
  button: string
  url: string
  footer: string
}

function render(m: AccountMail): { html: string; text: string } {
  const html = renderEmailHtml({
    preheader: m.intro,
    headline: m.headline,
    paragraphs: [m.intro],
    button: { label: m.button, url: m.url },
    footer: [m.footer],
  })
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
