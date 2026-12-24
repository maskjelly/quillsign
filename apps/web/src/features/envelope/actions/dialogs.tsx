import type { Envelope, Recipient } from '@quillsign/core'
import { useState } from 'react'
import { correctRecipient, deleteEnvelope, isApiClientError, remindRecipient, voidEnvelope } from '../../../lib/api'
import { Button, ConfirmDialog, Modal, Notice, TextField } from '../../../ui'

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

export function CorrectDialog({ envelope, recipient, onClose, onDone }: { envelope: Envelope; recipient: Recipient; onClose: () => void; onDone: (env: Envelope, text: string) => void }) {
  const [name, setName] = useState(recipient.name)
  const [email, setEmail] = useState(recipient.email)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const invited = recipient.status === 'sent' || recipient.status === 'viewed'
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const valid = name.trim().length > 0 && emailValid
  const emailChanged = email.trim() !== recipient.email
  const changed = name.trim() !== recipient.name || emailChanged

  const submit = async () => {
    if (!valid || !changed) return
    setBusy(true)
    setError(null)
    try {
      const env = await correctRecipient(envelope.id, recipient.id, {
        ...(name.trim() !== recipient.name ? { name: name.trim() } : {}),
        ...(emailChanged ? { email: email.trim() } : {}),
      })
      onDone(env, invited && emailChanged ? `New link sent to ${email.trim()}` : `Updated ${name.trim()}`)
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
            {invited && emailChanged ? 'Save and resend' : 'Save'}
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
      </form>
    </Modal>
  )
}
