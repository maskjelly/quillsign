import type { PutSmsRecipientRequest, ReminderSchedule, ReminderSettings, SmsRecipientSetting, SmsVerificationList } from '@quillsign/core'
import { api, isApiClientError, seg } from '../../lib/api'

// Composer-side calls for envelope settings that live outside the envelope resource:
// automatic reminders (community, decision backend:reminders), SMS codes per signer (ee, decision
// commercial:sms-verification) and embedded delivery per signer (ee, decision commercial:embedded-signing-api).

const env = (id: string) => `/envelopes/${seg(id)}`

export const reminderKey = (envelopeId: string) => ['envelopes', 'reminders', envelopeId] as const
export const smsKey = (envelopeId: string) => ['envelopes', 'sms', envelopeId] as const

export const getReminders = (envelopeId: string) => api.get<ReminderSchedule>(`${env(envelopeId)}/reminders`)
export const putReminders = (envelopeId: string, body: ReminderSettings) => api.put<ReminderSchedule>(`${env(envelopeId)}/reminders`, body)

/** Unavailable (ee not installed: 404) reads as "no SMS provider", so the option stays hidden. */
export async function getSmsVerification(envelopeId: string): Promise<SmsVerificationList> {
  try {
    return await api.get<SmsVerificationList>(`/ee${env(envelopeId)}/sms-verification`)
  } catch (err) {
    if (isApiClientError(err) && err.status === 404) return { available: false, items: [] }
    throw err
  }
}
export const putSmsVerification = (envelopeId: string, recipientId: string, body: PutSmsRecipientRequest) =>
  api.put<SmsRecipientSetting>(`/ee${env(envelopeId)}/sms-verification/${seg(recipientId)}`, body)
export const deleteSmsVerification = (envelopeId: string, recipientId: string) => api.del(`/ee${env(envelopeId)}/sms-verification/${seg(recipientId)}`)

export const putEmbeddedDelivery = (envelopeId: string, recipientId: string, embedded: boolean) =>
  api.put<{ recipientId: string; delivery: 'email' | 'embedded' }>(`/ee/embedded${env(envelopeId)}/recipients/${seg(recipientId)}`, { embedded })
