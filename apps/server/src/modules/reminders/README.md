# reminders (task #24, community)

Automatic reminder schedules per envelope.

- **API** (mounted at `/api`): `GET /api/envelopes/:id/reminders` (read) and `PUT` (write; draft or sent,
  else `409 invalid_state`) with `ReminderSettings {enabled, firstAfterDays 1-30, repeatEveryDays 1-30|null,
  maxReminders 1-10}`; both return `ReminderSchedule` (settings + per-signer `automaticSent`,
  `lastRemindedAt`, `nextReminderAt`). Types/limits: `@quillsign/core/api/reminders`; zod:
  `putReminderSettingsRequestSchema` in `@quillsign/core/api/schemas`. No row = off (defaults 3/3/3).
- **Job** `automatic-reminders` (every 10 min, registered in `main.ts`): `sendDueReminders(deps)` in `job.ts`.
  Rules in `schedule.ts` (pure): envelope `sent` and not expired, signer's turn (sequential order),
  anchor = `recipients.last_reminded_at ?? invited_at` (manual reminders push the schedule back),
  first interval `firstAfterDays`, then `repeatEveryDays`, at most `maxReminders`, never past
  `expires_at`, never the sender, and at most `MAX_AUTOMATIC_PER_EMAIL_PER_DAY` (3) automatic
  reminders per address per rolling 24 h across all envelopes (excess is deferred, not dropped).
- Each reminder = extra signing token + `reminder` mail (notifications layout via `signMailTask`) +
  audit `recipient.reminded` by the system actor with `data.automatic = true, reminderNumber`.
  Compare-and-set on `last_reminded_at` makes concurrent runs/instances send once.
- Manual reminders stay in the envelopes module (`POST .../recipients/:rid/remind`, 1/hour).
- Tables (`schema.ts`): `envelope_reminder_settings` (PK envelope_id), `reminder_sends` (automatic sends log).
