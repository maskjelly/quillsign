import type { Id, IsoDateTime } from './common'

// ---- ee SMS verification for signers (task #109) ----
// Sender API: /api/ee/envelopes/:id/sms-verification[/:recipientId], /api/ee/sms/usage.
// Signer API: POST /api/sign/:token/sms/send -> SmsSendResponse, POST /api/sign/:token/sms/verify SmsVerifyRequest -> SignerView
// (types SmsVerificationView / SmsSendResponse / SmsVerifyRequest live in ./signer).

/** One recipient that must enter a texted code before viewing. The phone number is always masked. */
export interface SmsRecipientSetting {
  recipientId: Id
  phoneMasked: string // '+1 ••••••0123'
  verifiedAt: IsoDateTime | null // last successful verification
  locked: boolean // too many wrong codes; re-save the number to unlock
}
export interface SmsVerificationList {
  /** false when the server has no SMS provider configured: the option cannot be turned on. */
  available: boolean
  items: SmsRecipientSetting[]
}
/** PUT /api/ee/envelopes/:id/sms-verification/:recipientId (draft or sent; signers only). E.164, formatting allowed. */
export interface PutSmsRecipientRequest { phone: string }
export interface SmsUsage {
  period: string // 'YYYY-MM' (UTC)
  included: number | null // plan credits this month; null = not metered (self-host)
  used: number
  overage: number // messages beyond the included credits (billed)
  hardCap: number | null // no more messages this month beyond this; null = no cap
}
