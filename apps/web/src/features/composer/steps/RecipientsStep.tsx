import type { RecipientRole } from '@quillsign/core'
import { ArrowDown, ArrowUp, Mail, Plus, Trash, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { nextColorIndex } from '../../../components/pdf/recipients'
import { useSession } from '../../../lib/session'
import { Button, Card, ConfirmDialog, IconButton, plural, RecipientAvatar, Select, Switch, TextField, Textarea } from '../../../ui'
import { Disclosure } from '../Disclosure'
import { isCycledColor, isValidEmail, tempKey, type DraftMeta, type DraftRecipient } from '../model'
import { RecipientAdvanced } from '../recipients/RecipientAdvanced'
import type { SmsController } from '../recipients/useSms'
import { RemindersSection } from '../settings/RemindersSection'
import type { RemindersController } from '../settings/useReminders'
import type { ComposerStore } from '../store'
import { StepHead } from './StepHead'

const EXPIRY_OPTIONS = [7, 14, 30, 60, 90, 180, 365]
const ROLE_OPTIONS = [
  { value: 'signer', label: 'Needs to sign' },
  { value: 'cc', label: 'Gets a copy' },
]

type Pending = { kind: 'remove'; recipient: DraftRecipient } | { kind: 'cc'; recipient: DraftRecipient } | null

/**
 * Step 2 — Recipients and message (DESIGN.md §5.6 + §1.4 checkout-style form): one section per
 * concern with labels above and helper text below; per-recipient and envelope-level advanced options
 * (access code, SMS code, in-app signing, automatic reminders) collapse under "Advanced". Auto-saved.
 */
export function RecipientsStep({
  store,
  recipients,
  meta,
  fieldCount,
  ensureId,
  sms,
  setEmbedded,
  reminders,
}: {
  store: ComposerStore
  recipients: DraftRecipient[]
  meta: DraftMeta
  fieldCount: (key: string) => number
  ensureId: (key: string) => Promise<string>
  sms: SmsController
  setEmbedded: (recipientId: string, embedded: boolean) => Promise<void>
  reminders: RemindersController
}) {
  const { session } = useSession()
  const [orderOn, setOrderOn] = useState(() => recipients.some((r) => r.routingOrder !== 1))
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
        delivery: 'email',
      }
      return [...rs, row]
    })
    if (!preset) {
      requestAnimationFrame(() => {
        const inputs = document.querySelectorAll<HTMLInputElement>('.qsc-person input[data-name]')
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
  const s = reminders.settings
  const reminderSummary = !s ? null : s.enabled ? (s.repeatEveryDays ? `Reminders every ${plural(s.repeatEveryDays, 'day')}` : 'One reminder') : 'Reminders off'

  return (
    <div className="qsc-step-page qsc-recipients">
      <StepHead index={1} title="Who needs to sign?" lede="Signers get an email with a secure link. People who get a copy receive the completed PDF." />

      <Card
        className="qsc-section"
        title="Recipients"
        description={orderOn ? 'Same number = same step. The next step is invited once the previous one has signed.' : 'Everyone can sign at the same time.'}
        actions={<Switch checked={orderOn} onCheckedChange={toggleOrder} label="Signing order" className="qsc-order-switch" />}
      >
        {recipients.length === 0 ? (
          <div className="qsc-people-empty">
            <span className="qsc-people-empty-icon" aria-hidden>
              <UserPlus size={20} />
            </span>
            <p>Add the people who need to sign. You can add yourself too.</p>
          </div>
        ) : (
          <ol className="qsc-people">
            {recipients.map((r, i) => {
              const showErrors = touched.has(r.key)
              const nameErr = showErrors && !r.name.trim() ? 'Add a name' : undefined
              const emailErr = showErrors && !isValidEmail(r.email) ? (r.email.trim() ? 'That email doesn’t look right' : 'Add an email address') : undefined
              const dupe = !!r.email.trim() && emailCount(r.email) > 1
              const who = r.name.trim() || `recipient ${i + 1}`
              return (
                <li key={r.key} className="qsc-person">
                  <div className="qsc-person-head">
                    {orderOn && (
                      <div className="qsc-order">
                        <TextField
                          label={`Signing step for ${who}`}
                          hideLabel
                          fieldClassName="qsc-order-input"
                          type="number"
                          min={1}
                          max={99}
                          value={r.routingOrder}
                          onChange={(e) => patch(r.key, { routingOrder: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })}
                        />
                        <div className="qsc-order-moves">
                          <IconButton label={`Move ${who} up`} disabled={i === 0} onClick={() => move(i, -1)} tooltipPlacement="right">
                            <ArrowUp size={14} aria-hidden />
                          </IconButton>
                          <IconButton label={`Move ${who} down`} disabled={i === recipients.length - 1} onClick={() => move(i, 1)} tooltipPlacement="right">
                            <ArrowDown size={14} aria-hidden />
                          </IconButton>
                        </div>
                      </div>
                    )}
                    {r.role === 'signer' ? (
                      <RecipientAvatar name={r.name} email={r.email} colorIndex={r.colorIndex} size={32} decorative dashed={isCycledColor(recipients, r.key)} />
                    ) : (
                      <span className="qsc-cc-avatar" aria-hidden>
                        <Mail size={15} />
                      </span>
                    )}
                    <span className="qsc-person-title">
                      <strong>{r.name.trim() || `Recipient ${i + 1}`}</strong>
                      <span>{r.role === 'signer' ? (r.delivery === 'embedded' ? 'Signs in your app' : 'Signs by email link') : 'Receives the completed PDF'}</span>
                    </span>
                    <Select
                      label={`Role of ${who}`}
                      hideLabel
                      size="sm"
                      fieldClassName="qsc-role"
                      options={ROLE_OPTIONS}
                      value={r.role}
                      onChange={(e) => setRole(r, e.target.value as RecipientRole)}
                    />
                    <IconButton label={`Remove ${who}`} onClick={() => remove(r)}>
                      <Trash size={16} aria-hidden />
                    </IconButton>
                  </div>
                  <div className="qsc-person-fields">
                    <TextField
                      data-name
                      label="Full name"
                      autoComplete="off"
                      maxLength={200}
                      value={r.name}
                      error={nameErr}
                      onChange={(e) => patch(r.key, { name: e.target.value })}
                      onBlur={() => blur(r.key)}
                    />
                    <TextField
                      label="Email"
                      type="email"
                      autoComplete="off"
                      maxLength={320}
                      placeholder="name@company.com"
                      value={r.email}
                      error={emailErr}
                      hint={!emailErr && dupe ? 'This email is added more than once.' : undefined}
                      onChange={(e) => patch(r.key, { email: e.target.value })}
                      onBlur={() => blur(r.key)}
                    />
                  </div>
                  <RecipientAdvanced
                    recipient={r}
                    who={who}
                    patch={(p) => patch(r.key, p)}
                    ensureId={() => ensureId(r.key)}
                    sms={sms}
                    setEmbedded={setEmbedded}
                  />
                </li>
              )
            })}
          </ol>
        )}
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
      </Card>

      <Card className="qsc-section" title="Message" description="Everyone gets the same email with a link to the documents.">
        <div className="qsc-form">
          <TextField
            label="Subject"
            value={meta.subject}
            maxLength={200}
            placeholder={`Please sign: ${meta.title || 'your document'}`}
            hint="Leave empty to use the placeholder."
            onChange={(e) => store.setMeta({ subject: e.target.value })}
          />
          <Textarea
            label={
              <>
                Message <span className="qsc-optional">(optional)</span>
              </>
            }
            value={meta.message}
            maxLength={2000}
            rows={4}
            placeholder="Add a short note, for example what the document is and when you need it back."
            onChange={(e) => store.setMeta({ message: e.target.value })}
          />
          <Select
            label="Expires"
            fieldClassName="qsc-expiry"
            hint="After this, unsigned envelopes stop accepting signatures."
            value={String(meta.expiryDays)}
            options={[...new Set([...EXPIRY_OPTIONS, meta.expiryDays])].sort((a, b) => a - b).map((d) => ({ value: String(d), label: `In ${d} days` }))}
            onChange={(e) => store.setMeta({ expiryDays: Number(e.target.value) })}
          />
        </div>
      </Card>

      <Card className="qsc-section qsc-section-advanced" padding="none">
        <Disclosure label="Advanced options" summary={reminderSummary} defaultOpen={!!s?.enabled}>
          <RemindersSection reminders={reminders} />
        </Disclosure>
      </Card>

      <ConfirmDialog
        open={!!pending}
        title={pending?.kind === 'cc' ? `Change ${pendingName} to “Gets a copy”?` : `Remove ${pendingName}?`}
        body={pending?.kind === 'cc' ? `People who get a copy don’t sign, so their ${pendingFields} will be removed.` : `Their ${pendingFields} will be removed too.`}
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
