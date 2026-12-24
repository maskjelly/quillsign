import type { Branding } from './entitlements'
import type { DocumentInfo, Field } from './envelopes'
import type { EnvelopeStatus, Id, IsoDateTime, MarkMethod, RecipientRole, RecipientStatus, Sha256Hex } from './common'

// ---- signer (docs/ARCHITECTURE.md §10.5, §11) ----
export interface Disclosure { version: string; title: string; bodyMarkdown: string; sha256: Sha256Hex }
export type SignerState =
  | 'access_code_required' | 'verification_required' | 'consent_required' | 'ready'      // can act
  | 'not_your_turn' | 'signed' | 'declined'                      // this recipient cannot act now
  | 'envelope_completed' | 'envelope_declined' | 'envelope_voided' | 'envelope_expired'
export interface SignerField extends Omit<Field, 'value' | 'signatureId'> {
  mine: boolean
  recipientName: string                // for labelling other signers' fields
  prefill: string | null               // mine: name/email/date_signed suggestion, or the sender's text/checkbox prefill
  value: string | null                 // others' completed values (text/checkbox), null for mine until submit
  imageDataUrl: string | null          // others' completed signature/initials
}
export interface SignerView {
  state: SignerState
  envelope: { id: Id; title: string; message: string | null; status: EnvelopeStatus; expiresAt: IsoDateTime | null }
  sender: { name: string; email: string }
  recipient: { id: Id; name: string; email: string; role: RecipientRole; status: RecipientStatus; consentedAt: IsoDateTime | null }
  documents: DocumentInfo[]            // empty when state is access_code_required or envelope_voided/declined/expired
  fields: SignerField[]                // empty when documents is empty
  disclosure: Disclosure               // current version, shown when state === 'consent_required'
  downloads: { completed: boolean; certificate: boolean }  // both false once retention purged the files
  /** Set when document retention deleted this envelope's stored files (#162); downloads are then unavailable. */
  filesPurgedAt?: IsoDateTime | null
  branding: Branding | null
  accessCodeAttemptsLeft: number | null
  /** Extra signer verification (ee SMS one-time code); absent/null when none is required. */
  verification?: SignerVerificationView | null
  /** Present only when the page was opened from an embedded signing session (ee, docs/EMBEDDING.md). */
  embedded?: SignerEmbedding | null
}
/** Embedded mode for the signer page: hide app chrome and report progress to the host page via postMessage. */
export interface SignerEmbedding {
  protocol: 1
  /** Post every EmbeddedSignerMessage to each of these origins (window.parent.postMessage(msg, origin)); never to '*'. */
  messageOrigins: string[]
}
/** Messages the embedded signer page posts to the host page (docs/EMBEDDING.md). */
export type EmbeddedSignerEvent = 'ready' | 'signed' | 'declined' | 'error'
export interface EmbeddedSignerMessage {
  source: 'quillsign'
  protocol: 1
  event: EmbeddedSignerEvent
  envelopeId: Id
  recipientId: Id
  /** signed: the envelope status after this signature ('sent' or 'completed'). */
  envelopeStatus?: EnvelopeStatus
  /** error: a stable ApiError code (e.g. token_expired) or 'load_failed'. */
  code?: string
  message?: string
}
/** SMS one-time-code verification state for the signer page (ee). Never carries the code or the full number. */
export interface SmsVerificationView {
  method: 'sms'
  /** This browser passed the check (cookie qs_signer_sms, 12 h). */
  verified: boolean
  phoneMasked: string               // e.g. '+1 ••••••0123'
  codeSent: boolean                 // a code is outstanding (unexpired, unused)
  codeExpiresAt: IsoDateTime | null
  resendAvailableAt: IsoDateTime | null  // null = can send now (or never again: see sendsLeft)
  sendsLeft: number                 // codes this recipient may still request in the rolling 24 h window
  attemptsLeft: number              // wrong entries left before lockout
  locked: boolean                   // too many wrong codes; the sender must re-save the phone number
  /** The stored requirement's verifier (ee) is not loaded: nothing can be sent; actions answer 503 verification_unavailable. */
  unavailable?: boolean
}
export type SignerVerificationView = SmsVerificationView
export interface SmsSendResponse { verification: SmsVerificationView }
export interface SmsVerifyRequest { code: string }
export interface AccessCodeRequest { code: string }
export interface ConsentRequest { agreed: true; disclosureVersion: string }
export interface AdoptedMark { method: MarkMethod; imagePng: string }   // data:image/png;base64,…  ≤ 1 MB, ≤ 2000×1000 px
export interface SubmitSigningRequest {
  values: { fieldId: Id; value: string }[]   // text ≤ 1000 chars, name/email editable text, checkbox 'true'|'false'
  signature?: AdoptedMark                    // required if any own signature field
  initials?: AdoptedMark                     // required if any own initials field
  timeZone?: string                          // IANA, used to format date_signed (default UTC)
}
// date_signed values are always set by the server: formatted with Intl 'en-US' { dateStyle: 'long' } in timeZone.
// email fields are always the recipient's email (client value ignored).
export interface SubmitSigningResponse { recipientStatus: 'signed'; envelopeStatus: EnvelopeStatus; view: SignerView }
export interface DeclineRequest { reason: string }
