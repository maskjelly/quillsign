import type { AuditEvent, AuditEventType } from './api/audit'

// Plain-language sentences for audit events (DESIGN.md §5.11 timeline, §5.12 certificate event log).
// Shared by the web Timeline and the certificate so both read the same. Data keys are read defensively:
// an event written by an older server still produces a sentence.

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** White label (#219, as the certificate does since #166/#198): the system actor is never shown as Quillsign. */
export interface AuditTextOptions {
  whiteLabel?: boolean
  /** Workspace (branding) name shown for the system actor under white label; else "System". */
  brandName?: string | null
}

/** The label the server records for its own (system) actor. */
const SYSTEM_LABEL = 'Quillsign'

/** Display name of the actor: "Dana Okafor <dana@x.test>" becomes "Dana Okafor". */
export function actorName(label: string, opts: AuditTextOptions = {}): string {
  if (opts.whiteLabel && label.trim() === SYSTEM_LABEL) return opts.brandName?.trim() || 'System'
  const m = /^(.*?)\s*<[^>]*>/.exec(label)
  const name = m?.[1]?.trim()
  return name || label.trim() || 'Someone'
}

/** Subject of a recipient event: the recipient named in data, else the actor. */
function who(e: Pick<AuditEvent, 'actor' | 'data'>): string {
  return str(e.data.recipientName) ?? str(e.data.name) ?? str(e.data.email) ?? actorName(e.actor.label)
}

const withReason = (sentence: string, reason: unknown) => {
  const r = str(reason)
  return r ? `${sentence} Reason: “${r}”.` : sentence
}

const SENTENCES: Record<AuditEventType, (e: Pick<AuditEvent, 'actor' | 'data'>) => string> = {
  'envelope.created': (e) => {
    const template = str(e.data.templateTitle)
    return template
      ? `${actorName(e.actor.label)} created the envelope from the template “${template}”.`
      : `${actorName(e.actor.label)} created the envelope.`
  },
  'envelope.sent': (e) => `${actorName(e.actor.label)} sent the envelope for signature.`,
  'recipient.invited': (e) => `${who(e)} was invited to sign.`,
  'recipient.email_failed': (e) => `The email to ${who(e)} could not be delivered.`,
  'recipient.viewed': (e) =>
    e.data.authentication === 'account_session' ? `${who(e)} opened the document from their Quillsign account.` : `${who(e)} opened the document.`,
  'recipient.consented': (e) => `${who(e)} agreed to use electronic records and signatures.`,
  'recipient.access_code_passed': (e) => `${who(e)} entered the correct access code.`,
  'recipient.access_code_failed': (e) => `${who(e)} entered a wrong access code.`,
  'recipient.sms_sent': (e) => {
    const phone = str(e.data.phoneMasked)
    return phone ? `A verification code was texted to ${who(e)} at ${phone}.` : `A verification code was texted to ${who(e)}.`
  },
  'recipient.embedded_session': (e) => {
    const key = str(e.data.apiKeyName)
    const app = key ? `${actorName(e.actor.label)}'s app (API key “${key}”)` : `${actorName(e.actor.label)}'s app`
    return `${app} confirmed the identity of ${who(e)} and opened an embedded signing session.`
  },
  'recipient.sms_verified': (e) => `${who(e)} entered the correct text-message code.`,
  'recipient.sms_failed': (e) =>
    e.data.reason === 'delivery_failed' ? `The verification text to ${who(e)} could not be delivered.` : `${who(e)} entered a wrong text-message code.`,
  'recipient.signed': (e) => (e.data.authentication === 'account_session' ? `${who(e)} signed from their Quillsign account.` : `${who(e)} signed.`),
  'recipient.declined': (e) => withReason(`${who(e)} declined to sign.`, e.data.reason),
  'recipient.reminded': (e) => `${actorName(e.actor.label)} sent a reminder to ${str(e.data.recipientName) ?? str(e.data.email) ?? 'a recipient'}.`,
  'recipient.corrected': (e) => {
    const from = str(e.data.oldEmail)
    const to = str(e.data.newEmail)
    const base = `${actorName(e.actor.label)} corrected the details of ${str(e.data.recipientName) ?? to ?? 'a recipient'}`
    return from && to && from !== to ? `${base} (email ${from} → ${to}).` : `${base}.`
  },
  'envelope.completed': () => 'All signers finished. The envelope is completed.',
  'envelope.voided': (e) => withReason(`${actorName(e.actor.label)} voided the envelope.`, e.data.reason),
  'envelope.expired': () => 'The envelope expired before everyone signed.',
  'envelope.completion_failed': (e) => {
    const file = str(e.data.filename)
    return `The completed PDF could not be produced: the form fields in ${file ? `“${file}”` : 'a document'} cannot be flattened safely.`
  },
  'document.downloaded': (e) => {
    const file = str(e.data.filename)
    return file ? `${actorName(e.actor.label)} downloaded ${file}.` : `${actorName(e.actor.label)} downloaded the document.`
  },
  'envelope.files_purged': () => 'The stored files were deleted under the retention policy. Their fingerprints (SHA-256) and this audit trail are kept.',
  'envelope.legal_hold_placed': (e) => withReason(`${actorName(e.actor.label)} placed the envelope on legal hold.`, e.data.reason),
  'envelope.legal_hold_released': (e) => withReason(`${actorName(e.actor.label)} released the legal hold.`, e.data.reason),
  'user.deleted': () => 'The sender closed their Quillsign account. This audit trail and the certificate keep the names recorded at the time as evidence.',
  'document.integrity_failed': (e) => {
    const file = str(e.data.filename)
    const what = file ? `The stored copy of ${file}` : e.data.file === 'certificate' ? 'The stored certificate' : 'A stored document'
    return `${what} no longer matched its recorded SHA-256 fingerprint, so it was not served. The recorded fingerprint and this audit trail are unchanged.`
  },
}

/** One plain-language sentence for an audit event, e.g. "Dana Okafor signed." */
export function describeAuditEvent(event: Pick<AuditEvent, 'type' | 'actor' | 'data'>, opts: AuditTextOptions = {}): string {
  const fn = SENTENCES[event.type] as ((e: Pick<AuditEvent, 'actor' | 'data'>) => string) | undefined
  if (!fn) return event.type
  // Sentences name the actor via actorName(label): resolve the white-label system name once, up front.
  const label = actorName(event.actor.label, opts)
  return fn(label === event.actor.label ? event : { ...event, actor: { ...event.actor, label } })
}
