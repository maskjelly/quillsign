import type { ReminderSettings } from '@quillsign/core'
import { DEFAULT_REMINDER_SETTINGS } from '@quillsign/core/api/reminders'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiClientError } from '../../../lib/api'
import { getReminders, putReminders, reminderKey } from '../api'

// Automatic reminder settings of the draft (task #111, decision backend:reminders). Prefilled from
// GET .../reminders (default: off, no row), auto-saved like the rest of the composer (debounced PUT)
// and flushed before send.

export type ReminderSaveState = 'idle' | 'pending' | 'saving' | 'error'

export interface RemindersController {
  /** null while loading. */
  settings: ReminderSettings | null
  loadError: boolean
  state: ReminderSaveState
  error: string | null
  set: (patch: Partial<ReminderSettings>) => void
  /** Save pending changes now; rejects when they can't be saved. */
  flush: () => Promise<void>
}

const DEBOUNCE_MS = 600

export function useReminders(envelopeId: string): RemindersController {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: reminderKey(envelopeId), queryFn: () => getReminders(envelopeId), staleTime: 30_000 })
  const [local, setLocal] = useState<ReminderSettings | null>(null)
  const [state, setState] = useState<ReminderSaveState>('idle')
  const [error, setError] = useState<string | null>(null)
  const latest = useRef<ReminderSettings | null>(null)
  const dirty = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const running = useRef<Promise<void> | null>(null)

  const settings = local ?? query.data?.settings ?? (query.isError ? DEFAULT_REMINDER_SETTINGS : null)

  const save = useCallback(async (): Promise<void> => {
    if (running.current) await running.current.catch(() => undefined)
    if (!dirty.current || !latest.current) return
    const body = latest.current
    dirty.current = false
    setState('saving')
    const run = putReminders(envelopeId, body).then(
      (schedule) => {
        queryClient.setQueryData(reminderKey(envelopeId), schedule)
        setError(null)
        setState(dirty.current ? 'pending' : 'idle')
      },
      (err: unknown) => {
        dirty.current = true
        setState('error')
        setError(isApiClientError(err) ? err.message : 'Couldn’t save the reminder settings.')
        throw err
      },
    )
    running.current = run.finally(() => {
      running.current = null
    })
    return run
  }, [envelopeId, queryClient])

  const set = useCallback(
    (patch: Partial<ReminderSettings>) => {
      const base = latest.current ?? settings ?? DEFAULT_REMINDER_SETTINGS
      const next = { ...base, ...patch }
      latest.current = next
      dirty.current = true
      setLocal(next)
      setState('pending')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => void save().catch(() => undefined), DEBOUNCE_MS)
    },
    [settings, save],
  )

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    await save()
  }, [save])

  // Leaving the composer: save what's pending.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      if (dirty.current) void save().catch(() => undefined)
    },
    [save],
  )

  return { settings, loadError: query.isError, state, error, set, flush }
}

/** "3 days after they're invited, then every 3 days (at most 3 reminders)". */
export function describeReminders(s: ReminderSettings): string {
  if (!s.enabled) return 'Off. You can still remind people yourself from the envelope page.'
  const first = `${days(s.firstAfterDays)} after they’re invited`
  if (s.repeatEveryDays === null) return `One reminder, ${first}.`
  return `First ${first}, then every ${days(s.repeatEveryDays)}, up to ${s.maxReminders} reminder${s.maxReminders === 1 ? '' : 's'}.`
}

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`)
