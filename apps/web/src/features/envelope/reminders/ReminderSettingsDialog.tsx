import type { ReminderSchedule, ReminderSettings } from '@quillsign/core'
import { REMINDER_LIMITS } from '@quillsign/core/api/reminders'
import { useState } from 'react'
import { isApiClientError } from '../../../lib/api'
import { Button, Modal, Notice, SegmentedControl, Switch, TextField } from '../../../ui'
import { putReminderSettings } from '../api'

// Automatic reminder schedule on a sent envelope (task #111 detail half, decision backend:reminders).
// Same rules as the composer: first after 1-30 days, then every 1-30 days or only once, at most 1-10.

type Field = 'firstAfterDays' | 'repeatEveryDays' | 'maxReminders'

function parseWhole(v: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(v.trim())) return null
  const n = Number(v)
  return n >= min && n <= max ? n : null
}

export function ReminderSettingsDialog({
  envelopeId,
  settings,
  onClose,
  onSaved,
}: {
  envelopeId: string
  settings: ReminderSettings
  onClose: () => void
  onSaved: (next: ReminderSchedule) => void
}) {
  const [enabled, setEnabled] = useState(settings.enabled)
  const [first, setFirst] = useState(String(settings.firstAfterDays))
  const [repeat, setRepeat] = useState<'once' | 'repeat'>(settings.repeatEveryDays == null ? 'once' : 'repeat')
  const [every, setEvery] = useState(String(settings.repeatEveryDays ?? 3))
  const [max, setMax] = useState(String(settings.maxReminders))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [serverErrors, setServerErrors] = useState<Partial<Record<Field, string>>>({})

  const { daysMin, daysMax, maxRemindersMin, maxRemindersMax } = REMINDER_LIMITS
  const firstN = parseWhole(first, daysMin, daysMax)
  const everyN = parseWhole(every, daysMin, daysMax)
  const maxN = parseWhole(max, maxRemindersMin, maxRemindersMax)
  const dayError = `Enter ${daysMin} to ${daysMax} days.`
  const errors: Partial<Record<Field, string>> = enabled
    ? {
        firstAfterDays: firstN == null ? dayError : serverErrors.firstAfterDays,
        repeatEveryDays: repeat === 'repeat' && everyN == null ? dayError : serverErrors.repeatEveryDays,
        maxReminders: repeat === 'repeat' && maxN == null ? `Enter ${maxRemindersMin} to ${maxRemindersMax}.` : serverErrors.maxReminders,
      }
    : {}
  const invalid = Object.values(errors).some(Boolean)

  const save = async () => {
    if (invalid) return
    const body: ReminderSettings = enabled
      ? {
          enabled: true,
          firstAfterDays: firstN!,
          repeatEveryDays: repeat === 'repeat' ? everyN! : null,
          maxReminders: repeat === 'repeat' ? maxN! : 1,
        }
      : { ...settings, enabled: false }
    setBusy(true)
    setError(null)
    setServerErrors({})
    try {
      onSaved(await putReminderSettings(envelopeId, body))
    } catch (err) {
      setBusy(false)
      if (isApiClientError(err, 'validation_failed') && Array.isArray(err.details)) {
        const next: Partial<Record<Field, string>> = {}
        for (const d of err.details as { path?: string; message?: string }[]) {
          if (d.path === 'firstAfterDays' || d.path === 'repeatEveryDays' || d.path === 'maxReminders') next[d.path] = d.message
        }
        setServerErrors(next)
        if (Object.keys(next).length) return
      }
      setError(
        isApiClientError(err, 'invalid_state')
          ? 'This envelope is closed, so its reminders can’t change anymore.'
          : err instanceof Error
            ? err.message
            : 'Couldn’t save the reminder schedule.',
      )
    }
  }

  const clearServer = (f: Field) => setServerErrors((e) => ({ ...e, [f]: undefined }))

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      size="sm"
      title="Automatic reminders"
      description="We email signers who haven’t finished yet. Signing in your app (embedded) is never emailed."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={invalid} onClick={() => void save()}>
            Save schedule
          </Button>
        </>
      }
    >
      <form
        className="qs-stack qsd-reminder-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {error && <Notice tone="error">{error}</Notice>}
        <Switch checked={enabled} onCheckedChange={setEnabled} label="Send automatic reminders" description="Counted from the invitation or the last reminder, whichever is later." />
        {enabled && (
          <>
            <TextField
              label="First reminder after"
              inputMode="numeric"
              value={first}
              onChange={(e) => {
                setFirst(e.target.value)
                clearServer('firstAfterDays')
              }}
              trailing={<span className="qsd-unit">days</span>}
              error={errors.firstAfterDays}
            />
            <div className="qsd-field">
              <span className="qsd-field-label" aria-hidden>
                Then
              </span>
              <SegmentedControl
                label="After the first reminder"
                value={repeat}
                onChange={setRepeat}
                options={[
                  { value: 'once', label: 'Only once' },
                  { value: 'repeat', label: 'Keep reminding' },
                ]}
              />
            </div>
            {repeat === 'repeat' && (
              <div className="qsd-form-row">
                <TextField
                  label="Every"
                  inputMode="numeric"
                  value={every}
                  onChange={(e) => {
                    setEvery(e.target.value)
                    clearServer('repeatEveryDays')
                  }}
                  trailing={<span className="qsd-unit">days</span>}
                  error={errors.repeatEveryDays}
                />
                <TextField
                  label="At most"
                  inputMode="numeric"
                  value={max}
                  onChange={(e) => {
                    setMax(e.target.value)
                    clearServer('maxReminders')
                  }}
                  trailing={<span className="qsd-unit">reminders</span>}
                  error={errors.maxReminders}
                />
              </div>
            )}
          </>
        )}
      </form>
    </Modal>
  )
}
