import type { Id, IsoDateTime } from './common'

// ---- automatic reminders (task #24, decision backend:reminders) ----
// GET/PUT /api/envelopes/:id/reminders. Settings are per envelope; editable while draft or sent.

export const REMINDER_LIMITS = {
  /** firstAfterDays and repeatEveryDays range (whole days). */
  daysMin: 1,
  daysMax: 30,
  /** Automatic reminders per recipient per envelope. */
  maxRemindersMin: 1,
  maxRemindersMax: 10,
} as const

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: false,
  firstAfterDays: 3,
  repeatEveryDays: 3,
  maxReminders: 3,
}

export interface ReminderSettings {
  enabled: boolean
  /** Days after the signer was invited (or last reminded) before the first automatic reminder. */
  firstAfterDays: number
  /** Days between further automatic reminders; null = remind once only. */
  repeatEveryDays: number | null
  /** Most automatic reminders one recipient gets on this envelope (ignored when repeatEveryDays is null: 1). */
  maxReminders: number
}

export type PutReminderSettingsRequest = ReminderSettings

/** Per pending signer: how many automatic reminders went out and when the next is due (null = none planned). */
export interface RecipientReminderState {
  recipientId: Id
  automaticSent: number
  lastRemindedAt: IsoDateTime | null
  nextReminderAt: IsoDateTime | null
}

export interface ReminderSchedule {
  settings: ReminderSettings
  recipients: RecipientReminderState[]
}
