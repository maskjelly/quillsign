import type { RetentionPolicyMode, RetentionPolicyView } from '@quillsign/core'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Notice, Radio, RoleNote, TextField, useToast } from '../community'
import { errorText, fieldErrors, SaveFooter, SettingsCard, Tag } from '../shared'
import { approxDays, describeDays, putRetentionPolicy, retentionKeys } from './api'

type Mode = RetentionPolicyMode | 'plan'

/** Edit the workspace retention policy (PUT /api/ee/retention/policy). A policy can only shorten the plan window. */
export function PolicyCard({ view, canEdit }: { view: RetentionPolicyView; canEdit: boolean }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const eff = view.effective
  const planDays = eff.planRetentionDays
  // A stored policy that isn't in effect (plan no longer includes retention policies) shows as the plan default.
  const initial = useMemo(
    () => ({ mode: (eff.source === 'policy' ? (view.policy?.mode ?? 'plan') : 'plan') as Mode, days: String(view.policy?.days ?? planDays ?? 365) }),
    [view.policy, eff.source, planDays],
  )
  const [mode, setMode] = useState<Mode>(initial.mode)
  const [days, setDays] = useState(initial.days)
  useEffect(() => {
    setMode(initial.mode)
    setDays(initial.days)
  }, [initial])

  const save = useMutation({
    mutationFn: () => putRetentionPolicy(mode === 'days' ? { mode, days: Number.parseInt(days, 10) } : { mode }),
    onSuccess: (next) => {
      client.setQueryData(retentionKeys.policy, next)
      void client.invalidateQueries({ queryKey: retentionKeys.workspace })
      toast({ tone: 'success', message: 'Retention policy saved.' })
    },
  })

  const n = Number.parseInt(days, 10)
  const tooLong = mode === 'days' && planDays !== null && Number.isFinite(n) && n > planDays
  const invalid = mode === 'days' && (!Number.isInteger(n) || n < 1 || n > 36500)
  const dirty = mode !== initial.mode || (mode === 'days' && days !== initial.days)
  const errors = fieldErrors(save.error)
  const disabled = !canEdit

  return (
    <SettingsCard
      id="retention-policy"
      title="Retention policy"
      description="Files of completed, declined, voided and expired envelopes are deleted this long after the envelope finished. The record, document fingerprints and audit trail are always kept."
      onSubmit={() => save.mutate()}
      footer={
        canEdit ? (
          <SaveFooter
            dirty={dirty}
            saving={save.isPending}
            disabled={invalid || tooLong}
            onDiscard={() => {
              setMode(initial.mode)
              setDays(initial.days)
            }}
            note="Applies to every finished envelope. Nothing is deleted before the date in the sender’s warning email."
          />
        ) : undefined
      }
    >
      <div className="qse-summary">
        <div>
          <span className="qse-summary__label">Files are kept</span>
          <span className="qse-summary__value">{eff.retentionDays === null ? 'Indefinitely' : describeDays(eff.retentionDays)}</span>
        </div>
        <Tag tone={eff.source === 'policy' ? 'accent' : 'neutral'}>{eff.source === 'policy' ? 'Workspace policy' : 'Plan default'}</Tag>
      </div>
      {eff.warningDays > 0 && eff.retentionDays !== null && (
        <p className="qse-help">Senders get an email {eff.warningDays} days before an envelope’s files are deleted.</p>
      )}
      <div className="qse-divider" />
      <fieldset className="qse-radios" disabled={disabled}>
        <legend className="qse-visually-hidden">Retention rule</legend>
        <Radio
          name="retention-mode"
          label="Use the plan default"
          description={planDays === null ? 'Your plan keeps files until someone deletes the envelope.' : `Your plan keeps files for ${describeDays(planDays)}.`}
          checked={mode === 'plan'}
          onChange={() => setMode('plan')}
        />
        <Radio name="retention-mode" label="Delete files after a set time" description="Shorter than the plan default, for data-minimisation rules." checked={mode === 'days'} onChange={() => setMode('days')} />
        {mode === 'days' && (
          <div className="qse-radios__nested">
            <TextField
              label="Days after the envelope finishes"
              inputMode="numeric"
              value={days}
              onChange={(e) => setDays(e.target.value.replace(/\D/g, '').slice(0, 5))}
              trailing={<span className="qse-unit">days</span>}
              error={
                errors.days ??
                (tooLong ? `Your plan keeps files for at most ${planDays} days; a policy can only shorten that.` : invalid && days ? 'Enter a number from 1 to 36,500.' : undefined)
              }
              hint={!tooLong && !invalid && approxDays(n) ? `That’s ${approxDays(n)}.` : undefined}
              fieldClassName="qse-field-sm"
              className="qse-tabular"
            />
          </div>
        )}
        <Radio
          name="retention-mode"
          label="Keep files indefinitely"
          description={planDays === null ? 'Files stay until someone deletes the envelope.' : `Not available: your plan deletes files after ${describeDays(planDays)}.`}
          checked={mode === 'forever'}
          disabled={planDays !== null}
          onChange={() => setMode('forever')}
        />
      </fieldset>
      {!canEdit && <RoleNote>Only workspace owners and admins can change the retention policy.</RoleNote>}
      {save.isError && !errors.days && <Notice tone="error">{errorText(save.error)}</Notice>}
    </SettingsCard>
  )
}
