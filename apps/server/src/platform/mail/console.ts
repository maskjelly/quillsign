import type { Logger } from '../logger'
import type { Mailer } from './index'

/** Logs a one-line summary of each mail (no bodies, no links: links may carry tokens). */
export function createConsoleMailer(log: Logger): Mailer {
  return {
    async send(msg) {
      log.info('mail (console driver)', { to: msg.to, subject: msg.subject, kind: msg.meta.kind, envelopeId: msg.meta.envelopeId })
    },
  }
}
