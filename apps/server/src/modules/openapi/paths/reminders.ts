import type { ApiFragment, OperationSpec } from '../types'

// GET/PUT /api/envelopes/:id/reminders: automatic reminders. Schemas are community components.
// The manual "remind now" call is documented with the envelope routes.

const reminderOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/envelopes/:id/reminders', tag: 'Reminders', auth: 'user',
    summary: 'Get reminder settings and schedule',
    description: 'Settings of the envelope plus, for each signer, the number of automatic reminders sent and when the next is due (nextReminderAt is null when none is planned). Envelopes without saved settings have reminders off.',
    responses: { 200: { json: 'ReminderSchedule', description: 'Settings and per-signer state.' } },
  },
  {
    method: 'put', path: '/api/envelopes/:id/reminders', tag: 'Reminders', auth: 'user',
    summary: 'Set reminder settings',
    description: 'Replaces all settings; allowed while the envelope is a draft or sent. Reminders go only to the signer whose turn it is, never to the sender and never after expiry. repeatEveryDays null means one reminder. One email address receives at most 3 automatic reminders per 24 hours across all envelopes; further ones are delayed.',
    body: { json: 'PutReminderSettingsRequest' },
    responses: { 200: { json: 'ReminderSchedule', description: 'The saved settings and resulting schedule.' } },
    errors: ['invalid_state', 'forbidden'],
  },
]

export const remindersFragment: ApiFragment = { operations: reminderOperations }
