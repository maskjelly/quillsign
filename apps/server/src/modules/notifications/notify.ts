import type { Branding } from '@quillsign/core'
import type { Deps } from '../../platform/context'
import type { MailKind, MailMessage } from '../../platform/mail/index'
import { isWhiteLabel, renderEmail, type EmailContent } from './layout'

// notify.*: one function per envelope MailKind (DESIGN.md §5.14 subject/headline/button table).
// Every URL in a mail is also in meta.links so tests and agents never parse HTML. Failures are logged and
// reported as `false`; callers decide whether to audit recipient.email_failed. Never throws.

export interface EnvelopeRef { id: string; title: string; message: string | null; subject: string | null; workspaceId: string }
export interface Person { name: string; email: string }

/** " with Quillsign" in footer lines, dropped for white-label workspaces (task #166). */
function withQuillsign(branding: Branding | null): string {
  return isWhiteLabel(branding) ? '' : ' with Quillsign'
}

const FORWARD_WARNING = "Don't forward this email: the link lets anyone sign as you."

async function deliver(
  deps: Pick<Deps, 'mailer' | 'log'>,
  msg: { to: string; subject: string; kind: MailKind; envelopeId: string; recipientId?: string; userId?: string; links: Record<string, string> },
  content: EmailContent,
  attachments?: MailMessage['attachments'],
): Promise<boolean> {
  const { html, text } = renderEmail(content)
  try {
    await deps.mailer.send({
      to: msg.to,
      subject: msg.subject,
      html,
      text,
      ...(attachments?.length ? { attachments } : {}),
      meta: { kind: msg.kind, envelopeId: msg.envelopeId, recipientId: msg.recipientId, userId: msg.userId, links: msg.links },
    })
    return true
  } catch (err) {
    deps.log.error('mail send failed', { kind: msg.kind, envelopeId: msg.envelopeId, recipientId: msg.recipientId, err })
    return false
  }
}

/** Strip CR/LF and clamp; subjects are user-influenced (title). */
function subjectSafe(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').slice(0, 250)
}

export type SignRequestVariant = 'invite' | 'your_turn' | 'reminder' | 'corrected'

const SIGN_COPY: Record<SignRequestVariant, { kind: MailKind; subject: (sender: string, title: string) => string; headline: string }> = {
  invite: { kind: 'sign_request', subject: (s, t) => `${s} sent you "${t}" to sign`, headline: 'Please review and sign' },
  your_turn: { kind: 'sign_request', subject: (_s, t) => `It's your turn to sign "${t}"`, headline: "It's your turn to sign" },
  reminder: { kind: 'reminder', subject: (_s, t) => `Reminder: "${t}" is waiting for your signature`, headline: 'Still waiting for your signature' },
  corrected: { kind: 'corrected', subject: (_s, t) => `Updated signing link for "${t}"`, headline: 'Your signing link has changed' },
}

export function notifySignRequest(
  deps: Pick<Deps, 'mailer' | 'log'>,
  input: {
    variant: SignRequestVariant
    envelope: EnvelopeRef
    sender: Person
    recipient: Person & { id: string }
    signUrl: string
    hasAccessCode: boolean
    expiresAt: Date | null
    branding: Branding | null
  },
): Promise<boolean> {
  const copy = SIGN_COPY[input.variant]
  const { envelope, sender, recipient } = input
  const custom = input.variant === 'invite' && envelope.subject ? envelope.subject : null
  const paragraphs = [
    `Hi ${recipient.name},`,
    input.variant === 'corrected'
      ? `${sender.name} (${sender.email}) updated your details on "${envelope.title}". Earlier links no longer work; use the button below.`
      : `${sender.name} (${sender.email}) has asked you to sign "${envelope.title}".`,
  ]
  if (input.hasAccessCode) paragraphs.push(`You'll need an access code from ${sender.name} to open it.`)
  if (input.expiresAt) paragraphs.push(`Please sign before ${input.expiresAt.toUTCString().replace(' GMT', ' UTC')}.`)
  return deliver(
    deps,
    {
      to: recipient.email,
      subject: subjectSafe(custom ?? copy.subject(sender.name, envelope.title)),
      kind: copy.kind,
      envelopeId: envelope.id,
      recipientId: recipient.id,
      links: { sign: input.signUrl },
    },
    {
      preheader: `${sender.name} is waiting for your signature on "${envelope.title}".`,
      headline: copy.headline,
      paragraphs,
      quote: input.variant === 'invite' || input.variant === 'your_turn' ? (envelope.message ? { author: sender.name, text: envelope.message } : null) : null,
      button: { label: 'Review and sign', url: input.signUrl },
      footer: [`You received this because ${sender.name} asked you to sign a document${withQuillsign(input.branding)}.`, FORWARD_WARNING],
      branding: input.branding,
    },
  )
}

export function notifyCompleted(
  deps: Pick<Deps, 'mailer' | 'log'>,
  input: {
    envelope: EnvelopeRef
    to: Person & { recipientId?: string; userId?: string }
    downloadUrl: string
    isSender: boolean
    attachment: { filename: string; content: Uint8Array } | null
    branding: Branding | null
  },
): Promise<boolean> {
  const { envelope, to } = input
  const paragraphs = [
    `Hi ${to.name},`,
    `Everyone has signed "${envelope.title}". The completed document, with its certificate of completion, is ready.`,
    input.attachment
      ? 'A copy is attached to this email. Keep it for your records.'
      : 'Download your copy with the button below and keep it for your records.',
  ]
  if (!input.isSender) paragraphs.push('Your download link stays valid for a limited time.')
  return deliver(
    deps,
    {
      to: to.email,
      subject: subjectSafe(`Completed: "${envelope.title}"`),
      kind: 'completed',
      envelopeId: envelope.id,
      recipientId: to.recipientId,
      userId: to.userId,
      links: { download: input.downloadUrl },
    },
    {
      preheader: `"${envelope.title}" is complete.`,
      headline: 'Everyone has signed',
      paragraphs,
      button: { label: 'Download document', url: input.downloadUrl },
      footer: [input.isSender ? `You received this because you sent this document${withQuillsign(input.branding)}.` : 'You received this because you were a recipient of this document.'],
      branding: input.branding,
    },
    input.attachment ? [{ filename: input.attachment.filename, contentType: 'application/pdf', content: input.attachment.content }] : undefined,
  )
}

export function notifyDeclined(
  deps: Pick<Deps, 'mailer' | 'log'>,
  input: { envelope: EnvelopeRef; to: Person & { recipientId?: string; userId?: string }; decliner: Person; reason: string; envelopeUrl: string | null; branding: Branding | null },
): Promise<boolean> {
  const { envelope, to, decliner } = input
  return deliver(
    deps,
    {
      to: to.email,
      subject: subjectSafe(`Declined: "${envelope.title}"`),
      kind: 'declined',
      envelopeId: envelope.id,
      recipientId: to.recipientId,
      userId: to.userId,
      links: input.envelopeUrl ? { envelope: input.envelopeUrl } : {},
    },
    {
      preheader: `${decliner.name} declined to sign "${envelope.title}".`,
      headline: `${decliner.name} declined to sign`,
      paragraphs: [`Hi ${to.name},`, `${decliner.name} (${decliner.email}) declined to sign "${envelope.title}". No one else can sign it now.`],
      quote: { author: decliner.name, text: input.reason },
      button: input.envelopeUrl ? { label: 'View envelope', url: input.envelopeUrl } : null,
      footer: ['You received this because you were part of this signing request.'],
      branding: input.branding,
    },
  )
}

export function notifyVoided(
  deps: Pick<Deps, 'mailer' | 'log'>,
  input: { envelope: EnvelopeRef; to: Person & { recipientId: string }; sender: Person; reason: string; branding: Branding | null },
): Promise<boolean> {
  const { envelope, to, sender } = input
  return deliver(
    deps,
    { to: to.email, subject: subjectSafe(`Cancelled: "${envelope.title}"`), kind: 'voided', envelopeId: envelope.id, recipientId: to.recipientId, links: {} },
    {
      preheader: `${sender.name} cancelled "${envelope.title}".`,
      headline: `${sender.name} cancelled this document`,
      paragraphs: [`Hi ${to.name},`, `${sender.name} (${sender.email}) cancelled "${envelope.title}". You don't need to do anything, and earlier signing links no longer work.`],
      quote: { author: sender.name, text: input.reason },
      button: null,
      footer: ['You received this because you were asked to sign this document.'],
      branding: input.branding,
    },
  )
}

export function notifyExpired(
  deps: Pick<Deps, 'mailer' | 'log'>,
  input: { envelope: EnvelopeRef; to: Person & { userId: string }; envelopeUrl: string; branding: Branding | null },
): Promise<boolean> {
  const { envelope, to } = input
  return deliver(
    deps,
    { to: to.email, subject: subjectSafe(`Expired: "${envelope.title}"`), kind: 'expired', envelopeId: envelope.id, userId: to.userId, links: { envelope: input.envelopeUrl } },
    {
      preheader: `"${envelope.title}" expired before everyone signed.`,
      headline: 'This document expired before everyone signed',
      paragraphs: [`Hi ${to.name},`, `"${envelope.title}" passed its expiration date before every signer finished. You can send it again as a new envelope.`],
      button: { label: 'View envelope', url: input.envelopeUrl },
      footer: [`You received this because you sent this document${withQuillsign(input.branding)}.`],
      branding: input.branding,
    },
  )
}
