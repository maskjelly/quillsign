import type { RecipientRole } from '@quillsign/core'
import { ArrowDown, ArrowUp, KeyRound, Lock, Plus, Trash, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { nextColorIndex } from '../../../components/pdf/recipients'
import { useSession } from '../../../lib/session'
import { Button, ConfirmDialog, IconButton, Menu, plural, Select, Switch, TextField, Textarea } from '../../../ui'
import { RecipientDot } from '../../envelope/kit'
import { isCycledColor, isValidEmail, tempKey, type DraftMeta, type DraftRecipient } from '../model'
import type { ComposerStore } from '../store'

const EXPIRY_OPTIONS = [7, 14, 30, 60, 90, 180, 365]
const ROLE_OPTIONS = [
  { value: 'signer', label: 'Signer' },
  { value: 'cc', label: 'Gets a copy' },
]

type Pending = { kind: 'remove'; recipient: DraftRecipient } | { kind: 'cc'; recipient: DraftRecipient } | null

/**
 * Step 2 — Recipients (DESIGN.md §5.6): colour dot per row, name, email, role, ⋯ menu (access code,
 * remove), optional signing order, message + expiration. Edits auto-save.
 */
export function RecipientsStep({
  store,
  recipients,
  meta,
  fieldCount,
}: {
  store: ComposerStore
  recipients: DraftRecipient[]
  meta: DraftMeta
  fieldCount: (key: string) => number
}) {
  const { session } = useSession()
  const [orderOn, setOrderOn] = useState(() => recipients.some((r) => r.routingOrder !== 1))
  // Access codes being typed: kept here (not in the draft) so auto-save never resets the input.
  const [codes, setCodes] = useState<Record<string, string>>({})
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [pending, setPending] = useState<Pending>(null)

  const add = (preset?: { name: string; email: string }) => {
    store.setRecipients((rs) => {
      const used = rs.filter((r) => r.role === 'signer').map((r) => r.colorIndex)
      const maxOrder = rs.reduce((m, r) => Math.max(m, r.routingOrder), 0)
      const row: DraftRecipient = {
        key: tempKey(),
        name: preset?.name ?? '',
        email: preset?.email ?? '',
        role: 'signer',
        routingOrder: orderOn ? maxOrder + 1 : 1,
        colorIndex: nextColorIndex(used),
        hasAccessCode: false,
      }
      return [...rs, row]
    })
    if (!preset) {
      requestAnimationFrame(() => {
        const inputs = document.querySelectorAll<HTMLInputElement>('.qsc-recipient-row input[data-name]')
        inputs[inputs.length - 1]?.focus()
      })
    }
  }

  const patch = (key: string, p: Partial<DraftRecipient>) => store.setRecipients((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))
  const removeNow = (key: string) => store.setRecipients((rs) => rs.filter((x) => x.key !== key))

  const remove = (r: DraftRecipient) => (fieldCount(r.key) ? setPending({ kind: 'remove', recipient: r }) : removeNow(r.key))
  const setRole = (r: DraftRecipient, role: RecipientRole) =>
    role === 'cc' && fieldCount(r.key) ? setPending({ kind: 'cc', recipient: r }) : patch(r.key, { role })

  const toggleOrder = (on: boolean) => {
    setOrderOn(on)
    store.setRecipients((rs) => rs.map((r, i) => ({ ...r, routingOrder: on ? i + 1 : 1 })))
  }

  const move = (index: number, delta: number) =>
    store.setRecipients((rs) => {
      const next = [...rs]
      const [row] = next.splice(index, 1)
      next.splice(index + delta, 0, row!)
      return next.map((r, i) => ({ ...r, routingOrder: i + 1 }))
    })

  const me = session?.user
  const meAdded = !!me && recipients.some((r) => r.email.trim().toLowerCase() === me.email.toLowerCase())
  const blur = (key: string) => setTouched((t) => new Set(t).add(key))
  const emailCount = (email: string) => recipients.filter((r) => r.email.trim().toLowerCase() === email.trim().toLowerCase()).length
  const pendingName = pending ? pending.recipient.name || pending.recipient.email || 'This recipient' : ''
  const pendingFields = pending ? plural(fieldCount(pending.recipient.key), 'placed field') : ''

  return (
    <div className="qsc-step-page qsc-recipients">
      <div className="qsc-step-head">
        <h1>Who needs to sign or receive a copy?</h1>
        <p>Signers get a link to sign. People who get a copy receive the completed PDF.</p>
      </div>

      <Switch
        checked={orderOn}
        onCheckedChange={toggleOrder}
        label="Set signing order"
        description={orderOn ? 'Signers with the same number sign at the same time. The next number is invited when they’ve all signed.' : 'Off: everyone can sign at the same time.'}
        className="qsc-order-switch"
      />

      <ol className="qsc-recipient-list">
        {recipients.map((r, i) => {
          const showErrors = touched.has(r.key)
          const nameErr = showErrors && !r.name.trim() ? 'Add a name' : undefined
          const emailErr = showErrors && !isValidEmail(r.email) ? (r.email.trim() ? 'That email doesn’t look right' : 'Add an email address') : undefined
          const dupe = !!r.email.trim() && emailCount(r.email) > 1
          const typing = codes[r.key]
          const locked = (r.hasAccessCode && r.accessCode !== null) || (typeof r.accessCode === 'string' && r.accessCode.length >= 4)
          const who = r.name || `recipient ${i + 1}`
          return (
            <li key={r.key} className={`qsc-recipient-row${orderOn ? ' ordered' : ''}`}>
              <div className="qsc-recipient-main">
                {orderOn && (
                  <div className="qsc-order">
                    <TextField
                      label={`Signing order for ${who}`}
                      hideLabel
                      className="qsc-order-input"
                      type="number"
                      min={1}
                      max={99}
                      value={r.routingOrder}
                      onChange={(e) => patch(r.key, { routingOrder: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })}
                    />
                    <div className="qsc-order-moves">
                      <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)} tooltipPlacement="right">
                        <ArrowUp size={14} aria-hidden />
                      </IconButton>
                      <IconButton label="Move down" disabled={i === recipients.length - 1} onClick={() => move(i, 1)} tooltipPlacement="right">
                        <ArrowDown size={14} aria-hidden />
                      </IconButton>
                    </div>
                  </div>
                )}
                <span className="qsc-recipient-color" title={r.role === 'cc' ? 'Gets a copy: no fields' : 'Field colour'}>
                  {r.role === 'signer' ? <RecipientDot colorIndex={r.colorIndex} dashed={isCycledColor(recipients, r.key)} /> : <span className="qsc-dot-none" aria-hidden />}
                </span>
                <TextField
                  data-name
                  label="Name"
                  hideLabel
                  fieldClassName="qsc-recipient-name"
                  placeholder="Full name"
                  autoComplete="off"
                  maxLength={200}
                  value={r.name}
                  error={nameErr}
                  onChange={(e) => patch(r.key, { name: e.target.value })}
                  onBlur={() => blur(r.key)}
                />
                <TextField
                  label="Email"
                  hideLabel
                  fieldClassName="qsc-recipient-email"
                  type="email"
                  placeholder="Email address"
                  autoComplete="off"
                  maxLength={320}
                  value={r.email}
                  error={emailErr}
                  hint={!emailErr && dupe ? 'This email is added more than once.' : undefined}
                  onChange={(e) => patch(r.key, { email: e.target.value })}
                  onBlur={() => blur(r.key)}
                />
                <Select
                  label="Role"
                  hideLabel
                  fieldClassName="qsc-recipient-role"
                  options={ROLE_OPTIONS}
                  value={r.role}
                  onChange={(e) => setRole(r, e.target.value as RecipientRole)}
                />
                <span className="qsc-recipient-tools">
                  {locked && typing === undefined && <Lock size={15} className="qsc-lock" aria-label="Access code required" />}
                  <Menu
                    label={`Options for ${who}`}
                    items={[
                      locked
                        ? { label: 'Remove access code', icon: <KeyRound size={15} aria-hidden />, onSelect: () => patch(r.key, { accessCode: r.hasAccessCode ? null : undefined }) }
                        : { label: 'Require access code…', icon: <KeyRound size={15} aria-hidden />, onSelect: () => setCodes((c) => ({ ...c, [r.key]: '' })) },
                      { label: 'Remove', icon: <Trash size={15} aria-hidden />, tone: 'danger', onSelect: () => remove(r) },
                    ]}
                  />
                </span>
              </div>
              {typing !== undefined && (
                <div className="qsc-access-row">
                  <Lock size={15} aria-hidden />
                  <TextField
                    label={`Access code for ${who}`}
                    hideLabel
                    fieldClassName="qsc-access-input"
                    value={typing}
                    autoFocus
                    maxLength={32}
                    placeholder="Access code"
                    error={typing.length > 0 && typing.length < 4 ? 'Use at least 4 characters.' : undefined}
                    onChange={(e) => {
                      const code = e.target.value
                      setCodes((c) => ({ ...c, [r.key]: code }))
                      if (code.length >= 4) patch(r.key, { accessCode: code })
                    }}
                  />
                  <span className="qsx-hint qsc-access-hint">Share it with them yourself, not by email.</span>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => {
                      setCodes((c) => {
                        const rest = { ...c }
                        delete rest[r.key]
                        return rest
                      })
                      if (typing.length < 4 && r.accessCode !== undefined && !r.hasAccessCode) patch(r.key, { accessCode: undefined })
                    }}
                  >
                    Done
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      {recipients.length === 0 && <p className="qsc-empty-line">No one added yet. Add the people who need to sign.</p>}

      <div className="qsc-add-row">
        <Button leadingIcon={<Plus size={16} aria-hidden />} onClick={() => add()}>
          Add recipient
        </Button>
        {me && !meAdded && (
          <Button variant="subtle" leadingIcon={<UserPlus size={16} aria-hidden />} onClick={() => add({ name: me.name, email: me.email })}>
            Add me
          </Button>
        )}
      </div>

      <section className="qsc-message" aria-labelledby="qsc-message-title">
        <h2 id="qsc-message-title" className="qsx-overline">
          Message
        </h2>
        <TextField
          label="Subject"
          value={meta.subject}
          maxLength={200}
          placeholder={`Please sign: ${meta.title || 'your document'}`}
          onChange={(e) => store.setMeta({ subject: e.target.value })}
        />
        <Textarea
          label="Message"
          value={meta.message}
          maxLength={2000}
          rows={4}
          placeholder="Add a note for everyone you’re sending this to (optional)"
          onChange={(e) => store.setMeta({ message: e.target.value })}
        />
        <Select
          label="Expires"
          fieldClassName="qsc-expiry"
          hint="Unsigned envelopes stop accepting signatures after this."
          value={String(meta.expiryDays)}
          options={[...new Set([...EXPIRY_OPTIONS, meta.expiryDays])].sort((a, b) => a - b).map((d) => ({ value: String(d), label: `in ${d} days` }))}
          onChange={(e) => store.setMeta({ expiryDays: Number(e.target.value) })}
        />
      </section>

      <ConfirmDialog
        open={!!pending}
        title={pending?.kind === 'cc' ? `Change ${pendingName} to “Gets a copy”?` : `Remove ${pendingName}?`}
        body={
          pending?.kind === 'cc'
            ? `People who get a copy don’t sign, so their ${pendingFields} will be removed.`
            : `Their ${pendingFields} will be removed too.`
        }
        confirmLabel={pending?.kind === 'cc' ? 'Change role' : 'Remove recipient'}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return
          if (pending.kind === 'cc') patch(pending.recipient.key, { role: 'cc' })
          else removeNow(pending.recipient.key)
          setPending(null)
        }}
      />
    </div>
  )
}
