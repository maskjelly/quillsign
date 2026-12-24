import type { Envelope, Recipient, SmsRecipientSetting } from '@quillsign/core'
import { useState } from 'react'
import { correctRecipient, deleteEnvelope, isApiClientError, remindRecipient, voidEnvelope } from '../../../lib/api'
import { Button, Checkbox, ConfirmDialog, Modal, Notice, TextField } from '../../../ui'
import { deleteSmsVerification, putSmsVerification } from '../../composer/api'
import { phoneLooksValid, SmsNumber, type SmsEdit } from './SmsNumber'

// Sender actions on an envelope (DESIGN.md §5.10): remind, correct details, void, delete draft.
// ConfirmDialog rules: title states the action, body the consequence, button repeats the verb.
// ConfirmDialog shows any error thrown by onConfirm, so these throw friendly messages.

const friendly = (err: unknown, fallback: string) => new Error(err instanceof Error && err.message ? err.message : fallback)

export function RemindDialog({ envelope, recipient, onClose, onDone }: { envelope: Envelope; recipient: Recipient; onClose: () => void; onDone: (text: string) => void }) {
  return (
    <ConfirmDialog
      open
      tone="primary"
      title={`Remind ${recipient.name}?`}
      body={`We’ll email ${recipient.email} a fresh link to sign “${envelope.title}”. Links you sent before keep working.`}
      confirmLabel="Send reminder"
      onCancel={onClose}
      onConfirm={async () => {
        try {
          await remindRecipient(envelope.id, recipient.id)
        } catch (err) {
          throw isApiClientError(err, 'rate_limited')
            ? new Error(`${recipient.name} was reminded less than an hour ago. You can send another reminder later.`)
            : friendly(err, 'Couldn’t send the reminder.')
        }
        onDone(`Reminder sent to ${recipient.name}`)
      }}
    />
  )
}

export function VoidDialog({ envelope, onClose, onDone }: { envelope: Envelope; onClose: () => void; onDone: (env: Envelope) => void }) {
  return (
    <ConfirmDialog
      open
      title="Void this envelope?"
      body="Nobody will be able to sign it anymore, and everyone who was invited gets an email saying so. This can’t be undone."
      confirmLabel="Void envelope"
      reason={{ label: 'Reason (shared with recipients)', placeholder: 'e.g. Terms changed, a new version is on its way', required: true, maxLength: 500 }}
      onCancel={onClose}
      onConfirm={async (reason) => {
        let next: Envelope
        try {
          next = await voidEnvelope(envelope.id, { reason })
        } catch (err) {
          throw friendly(err, 'Couldn’t void the envelope.')
        }
        onDone(next)
      }}
    />
  )
}

export function DeleteDraftDialog({ envelope, onClose, onDone }: { envelope: Envelope; onClose: () => void; onDone: () => void }) {
  return (
    <ConfirmDialog
      open
      title="Delete this draft?"
      body={`“${envelope.title}” and its uploaded documents will be removed. This can’t be undone.`}
      confirmLabel="Delete draft"
      onCancel={onClose}
      onConfirm={async () => {
        try {
          await deleteEnvelope(envelope.id)
        } catch (err) {
          throw friendly(err, 'Couldn’t delete the draft.')
        }
        onDone()
      }}
    />
  )
}

export function CorrectDialog({
  envelope,
  recipient,
  sms,
  onClose,
  onDone,
}: {
  envelope: Envelope
  recipient: Recipient
  /** This signer's text-message code setting, when they must enter one (ee). */
  sms?: SmsRecipientSetting
  onClose: () => void
  onDone: (env: Envelope | undefined, text: string) => void
}) {
  const [name, setName] = useState(recipient.name)
  const [email, setEmail] = useState(recipient.email)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [smsEdit, setSmsEdit] = useState<SmsEdit>({ kind: 'keep' })
  const [resend, setResend] = useState(true)
  const invited = recipient.status === 'sent' || recipient.status === 'viewed'
  const emailed = recipient.delivery !== 'embedded'
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const smsValid = smsEdit.kind !== 'change' || phoneLooksValid(smsEdit.phone)
  const valid = name.trim().length > 0 && emailValid && smsValid
  const emailChanged = email.trim() !== recipient.email
  const detailsChanged = name.trim() !== recipient.name || emailChanged
  const changed = detailsChanged || smsEdit.kind !== 'keep'
  // A new number: offer to email the signing link again so they know to look for the code (an email change already resends).
  const offerResend = smsEdit.kind === 'change' && invited && emailed && !emailChanged

  const submit = async () => {
    if (!valid || !changed) return
    setBusy(true)
    setError(null)
    try {
      const env = detailsChanged
        ? await correctRecipient(envelope.id, recipient.id, {
            ...(name.trim() !== recipient.name ? { name: name.trim() } : {}),
            ...(emailChanged ? { email: email.trim() } : {}),
          })
        : undefined
      let text = invited && emailChanged ? `New link sent to ${email.trim()}` : `Updated ${name.trim()}`
      if (smsEdit.kind === 'change') {
        const next = await putSmsVerification(envelope.id, recipient.id, { phone: smsEdit.phone.trim() })
        text = `Codes now go to ${next.phoneMasked}`
        if (offerResend && resend) {
          try {
            await remindRecipient(envelope.id, recipient.id)
            text += `. Link emailed to ${recipient.email} again`
          } catch (err) {
            if (!isApiClientError(err, 'rate_limited')) throw err
            text += '. They were emailed less than an hour ago, so the link wasn’t resent'
          }
        }
      } else if (smsEdit.kind === 'remove') {
        await deleteSmsVerification(envelope.id, recipient.id)
        text = `${name.trim()} no longer needs a text-message code`
      }
      onDone(env, text)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t update the recipient.')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      title={`Correct ${recipient.name}’s details`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!valid || !changed} onClick={() => void submit()}>
            {(invited && emailChanged) || (offerResend && resend) ? 'Save and resend' : 'Save'}
          </Button>
        </>
      }
    >
      <form
        className="qs-stack"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {error && <Notice tone="error">{error}</Notice>}
        <TextField label="Name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} autoFocus />
        <TextField
          label="Email"
          type="email"
          value={email}
          maxLength={320}
          error={email.trim() && !emailValid ? 'That email doesn’t look right' : undefined}
          onChange={(e) => setEmail(e.target.value)}
        />
        {invited && emailChanged && <Notice tone="warning">Their current link will stop working. We’ll send a new one to the address above.</Notice>}
        {sms && <SmsNumber setting={sms} edit={smsEdit} onChange={setSmsEdit} disabled={busy} />}
        {offerResend && (
          <Checkbox
            label={`Email ${recipient.name} their signing link again`}
            description="Their link keeps working. The next code is texted to the new number when they open it."
            checked={resend}
            onChange={(e) => setResend(e.target.checked)}
          />
        )}
      </form>
    </Modal>
  )
}
