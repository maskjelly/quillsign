import type { ReminderSchedule } from '@quillsign/core'
import { putReminderSettingsRequestSchema } from '@quillsign/core/api/schemas'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { loadEnvelopeFor } from '../auth/middleware'
import { expireIfDue } from '../envelopes/service'
import { putSettings, reminderSchedule } from './service'

// Mounted at /api (task #24): GET/PUT /api/envelopes/:id/reminders. Authz via loadEnvelopeFor (foreign ids -> 404).
// Manual "send a reminder now" stays POST /api/envelopes/:id/recipients/:rid/remind (envelopes module).
export function remindersRoutes() {
  const r = createRouter()

  r.get('/envelopes/:id/reminders', async (c) => {
    const deps = c.get('deps')
    const env = await expireIfDue(deps, await loadEnvelopeFor(c, c.req.param('id'), 'read'))
    return c.json<ReminderSchedule>(await reminderSchedule(deps, env))
  })

  r.put('/envelopes/:id/reminders', async (c) => {
    const deps = c.get('deps')
    const env = await expireIfDue(deps, await loadEnvelopeFor(c, c.req.param('id'), 'write'))
    const input = await parseJson(c, putReminderSettingsRequestSchema)
    await putSettings(deps, env, input)
    return c.json<ReminderSchedule>(await reminderSchedule(deps, env))
  })

  return r
}
