import type { ReminderSettings } from '@quillsign/core'
import { plural } from '../../../ui'

/** "Every 3 days after 3 days, up to 3" / "Once, 3 days after the invitation" / "Off". */
export function describeReminders(s: ReminderSettings): string {
  if (!s.enabled) return 'Off'
  if (s.repeatEveryDays == null) return `Once, ${plural(s.firstAfterDays, 'day')} after the invitation`
  return `After ${plural(s.firstAfterDays, 'day')}, then every ${plural(s.repeatEveryDays, 'day')}, up to ${s.maxReminders}`
}
