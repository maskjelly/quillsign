import type { Branding } from './entitlements'
import type { DocumentInfo, Field } from './envelopes'
import type { EnvelopeStatus, Id, IsoDateTime, MarkMethod, RecipientRole, RecipientStatus, Sha256Hex } from './common'

// ---- signer (docs/ARCHITECTURE.md §10.5, §11) ----
export interface Disclosure { version: string; title: string; bodyMarkdown: string; sha256: Sha256Hex }
export type SignerState =
  | 'access_code_required' | 'consent_required' | 'ready'      // can act
  | 'not_your_turn' | 'signed' | 'declined'                      // this recipient cannot act now
  | 'envelope_completed' | 'envelope_declined' | 'envelope_voided' | 'envelope_expired'
export interface SignerField extends Omit<Field, 'value' | 'signatureId'> {
  mine: boolean
  recipientName: string                // for labelling other signers' fields
  prefill: string | null               // mine: name/email/date_signed suggestion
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
  downloads: { completed: boolean; certificate: boolean }
  branding: Branding | null
  accessCodeAttemptsLeft: number | null
}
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
