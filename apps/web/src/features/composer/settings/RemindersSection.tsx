import { REMINDER_LIMITS } from '@quillsign/core/api/reminders'
import { BellRing } from 'lucide-react'
import { Notice, Select, Skeleton, Switch } from '../../../ui'
import { describeReminders, type RemindersController } from './useReminders'

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const DAY_CHOICES = [1, 2, 3, 4, 5, 7, 10, 14, 21, 30]
const dayOptions = (current: number | null) =>
  [...new Set([...DAY_CHOICES, ...(current ? [current] : [])])]
    .filter((d) => d >= REMINDER_LIMITS.daysMin && d <= REMINDER_LIMITS.daysMax)
    .sort((a, b) => a - b)
    .map((d) => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }))

/**
 * Automatic reminders (task #111): Switch + "First reminder after", "Then", "At most". Community
 * feature; saved with the draft and applied once the envelope is sent.
 */
export function RemindersSection({ reminders }: { reminders: RemindersController }) {
  const s = reminders.settings
  if (!s) return <Skeleton height={44} radius={6} />
  const once = s.repeatEveryDays === null
  return (
    <div className="qsc-option-group">
      <div className="qsc-option">
        <span className="qsc-option-icon" aria-hidden>
          <BellRing size={16} />
        </span>
        <Switch
          className="qsc-option-switch"
          checked={s.enabled}
          onCheckedChange={(enabled) => reminders.set({ enabled })}
          label="Automatic reminders"
          description={describeReminders(s)}
        />
      </div>
      {s.enabled && (
        <div className="qsc-reminder-grid">
          <Select
            label="First reminder after"
            value={String(s.firstAfterDays)}
            options={dayOptions(s.firstAfterDays)}
            onChange={(e) => reminders.set({ firstAfterDays: Number(e.target.value) })}
          />
          <Select
            label="Then"
            value={once ? 'once' : String(s.repeatEveryDays)}
            options={[{ value: 'once', label: 'Only once' }, ...dayOptions(s.repeatEveryDays).map((o) => ({ ...o, label: `Every ${o.label}` }))]}
            onChange={(e) => reminders.set({ repeatEveryDays: e.target.value === 'once' ? null : Number(e.target.value) })}
          />
          <Select
            label="At most"
            value={once ? '1' : String(s.maxReminders)}
            disabled={once}
            options={range(REMINDER_LIMITS.maxRemindersMin, REMINDER_LIMITS.maxRemindersMax).map((n) => ({ value: String(n), label: n === 1 ? '1 reminder' : `${n} reminders` }))}
            onChange={(e) => reminders.set({ maxReminders: Number(e.target.value) })}
          />
        </div>
      )}
      {reminders.state === 'error' && reminders.error && <Notice tone="error">{reminders.error}</Notice>}
      {reminders.loadError && <p className="qsx-hint">Couldn’t load the saved reminder settings. Changes you make here are still saved.</p>}
    </div>
  )
}
