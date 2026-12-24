// Mail adapter (docs/ARCHITECTURE.md §2, decision arch:adapters).

export type MailKind =
  | 'sign_request' | 'reminder' | 'completed' | 'declined' | 'voided' | 'expired' | 'password_reset'
  | 'verify_email' | 'corrected' | 'team_invitation'
  | 'retention_warning' // modules/retention: files of finished envelopes will be purged soon

export interface MailMessage {
  to: string
  subject: string
  text: string
  html: string
  attachments?: { filename: string; contentType: string; content: Uint8Array }[]
  /** `links` carries every URL in the mail (e.g. { sign: "http://…/sign/<token>" }) so tests never parse HTML. */
  meta: { kind: MailKind; envelopeId?: string; recipientId?: string; userId?: string; links: Record<string, string> }
}

export interface Mailer {
  send(msg: MailMessage): Promise<void>
}

export { createOutboxMailer, readOutbox, type OutboxRecord } from './outbox'
export { createConsoleMailer } from './console'
export { createSmtpMailer } from './smtp'
export { createResendMailer, MailSendError } from './resend'
