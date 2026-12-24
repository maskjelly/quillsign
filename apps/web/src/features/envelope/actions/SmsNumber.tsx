import type { SmsRecipientSetting } from '@quillsign/core'
import { Lock, MessageSquare } from 'lucide-react'
import { Button, TextField } from '../../../ui'

// Text-message code section of the Correct dialog (task #182 / #127): while the envelope is out, the
// sender can change a signer's mobile number (which also unlocks a locked code) or stop asking for a code.
// The full number is never sent back by the server, so changing it means typing the new one.

export type SmsEdit = { kind: 'keep' } | { kind: 'change'; phone: string } | { kind: 'remove' }

const digits = (v: string) => v.replace(/\D/g, '').length
/** Loose check before the server normalizes to E.164: a leading + and 8..15 digits. */
export const phoneLooksValid = (v: string) => /^\+[\d\s().-]+$/.test(v.trim()) && digits(v) >= 8 && digits(v) <= 15

export function SmsNumber({ setting, edit, onChange, disabled }: { setting: SmsRecipientSetting; edit: SmsEdit; onChange: (next: SmsEdit) => void; disabled?: boolean }) {
  const phone = edit.kind === 'change' ? edit.phone : ''
  return (
    <section className="qsd-sms-edit" aria-labelledby="qsd-sms-edit-title">
      <h3 id="qsd-sms-edit-title" className="qsd-sms-edit__title">
        Text-message code
      </h3>
      {edit.kind === 'change' ? (
        <TextField
          label="New mobile number"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={phone}
          maxLength={40}
          placeholder="+1 415 555 0123"
          leadingIcon={<MessageSquare size={15} aria-hidden />}
          hint={`Replaces ${setting.phoneMasked}. Include the country code.`}
          error={phone.trim() && !phoneLooksValid(phone) ? 'Include the country code, for example +1 415 555 0123' : undefined}
          onChange={(e) => onChange({ kind: 'change', phone: e.target.value })}
          trailing={
            <Button size="sm" variant="link" onClick={() => onChange({ kind: 'keep' })} disabled={disabled}>
              Keep current
            </Button>
          }
          autoFocus
        />
      ) : (
        <div className={edit.kind === 'remove' ? 'qsd-sms-edit__row is-removed' : 'qsd-sms-edit__row'}>
          <MessageSquare size={15} aria-hidden className="qsd-sms-edit__icon" />
          <span className="qsd-sms-edit__value">
            <span className="qsd-phone">{setting.phoneMasked}</span>
            {setting.locked && edit.kind === 'keep' && (
              <span className="qsd-tag is-warning">
                <Lock size={11} aria-hidden />
                Locked
              </span>
            )}
            {edit.kind === 'remove' && <span className="qsd-sms-edit__note">No code will be asked</span>}
          </span>
          <span className="qsd-sms-edit__actions">
            {edit.kind === 'remove' ? (
              <Button size="sm" variant="subtle" onClick={() => onChange({ kind: 'keep' })} disabled={disabled}>
                Undo
              </Button>
            ) : (
              <>
                <Button size="sm" onClick={() => onChange({ kind: 'change', phone: '' })} disabled={disabled}>
                  Change number
                </Button>
                <Button size="sm" variant="subtle" onClick={() => onChange({ kind: 'remove' })} disabled={disabled}>
                  Remove
                </Button>
              </>
            )}
          </span>
        </div>
      )}
      {setting.locked && edit.kind === 'keep' && (
        <p className="qsd-sms-edit__hint">Too many wrong codes were entered. Change the number, or enter the same one again, to unlock it.</p>
      )}
    </section>
  )
}
