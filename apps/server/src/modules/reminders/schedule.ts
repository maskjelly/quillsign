import type { ReminderSettings } from '@quillsign/core'
import { DEFAULT_REMINDER_SETTINGS } from '@quillsign/core/api/reminders'
import { currentRoutingOrder, type RoutingRecipient } from '@quillsign/core/envelope'

// Pure scheduling rules for automatic reminders (no I/O; shared by the job and GET .../reminders).
//
// A signer is due for an automatic reminder when ALL hold:
//  - the envelope is `sent`, not past expires_at, and its settings are enabled;
//  - it is the signer's turn (status sent|viewed in the current routing step);
//  - fewer than `maxReminders` automatic reminders went out (1 when repeatEveryDays is null);
//  - now >= anchor + interval, where anchor = recipients.last_reminded_at ?? invited_at (so a manual
//    reminder pushes the schedule back) and interval = firstAfterDays for the first automatic
//    reminder, repeatEveryDays afterwards;
//  - the signer is not the sender (they see "Needs your signature" in the app instead);
//  - the per-address daily cap (MAX_AUTOMATIC_PER_EMAIL_PER_DAY, across all envelopes) is not reached.

export const DAY_MS = 24 * 60 * 60 * 1000
/** Automatic reminders one email address may receive per rolling 24 h, across all envelopes. */
export const MAX_AUTOMATIC_PER_EMAIL_PER_DAY = 3

export type ReminderRecipient = RoutingRecipient & { email: string; invitedAt: Date | null; lastRemindedAt: Date | null }

export function effectiveMaxReminders(s: ReminderSettings): number {
  return s.repeatEveryDays === null ? 1 : s.maxReminders
}

/** When the next automatic reminder for this signer falls due, or null if none is planned. */
export function nextReminderAt(input: {
  settings: ReminderSettings
  envelope: { status: string; expiresAt: Date | null }
  senderEmail: string | null
  recipient: ReminderRecipient
  all: readonly RoutingRecipient[]
  automaticSent: number
}): Date | null {
  const { settings: s, envelope, recipient: r } = input
  if (!s.enabled || envelope.status !== 'sent' || !envelope.expiresAt) return null
  if (r.role !== 'signer' || (r.status !== 'sent' && r.status !== 'viewed')) return null
  if (r.routingOrder !== currentRoutingOrder(input.all)) return null
  if (input.senderEmail && r.email === input.senderEmail.toLowerCase()) return null
  if (input.automaticSent >= effectiveMaxReminders(s)) return null
  const anchor = r.lastRemindedAt ?? r.invitedAt
  if (!anchor) return null
  const days = input.automaticSent === 0 ? s.firstAfterDays : (s.repeatEveryDays ?? s.firstAfterDays)
  const at = new Date(anchor.getTime() + days * DAY_MS)
  return at.getTime() < envelope.expiresAt.getTime() ? at : null
}

export function settingsFromRow(row: ReminderSettings | null | undefined): ReminderSettings {
  if (!row) return { ...DEFAULT_REMINDER_SETTINGS }
  return { enabled: row.enabled, firstAfterDays: row.firstAfterDays, repeatEveryDays: row.repeatEveryDays, maxReminders: row.maxReminders }
}
