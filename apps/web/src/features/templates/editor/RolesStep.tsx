import type { RecipientRole } from '@quillsign/core'
import { ArrowDown, ArrowUp, Plus, Trash } from 'lucide-react'
import { useState } from 'react'
import { nextColorIndex } from '../../../components/pdf/recipients'
import { Button, ConfirmDialog, IconButton, plural, Select, Switch, TextField, Textarea } from '../../../ui'
import { RecipientDot } from '../../envelope/kit'
import { tempKey } from '../../composer/model'
import { StepHead } from '../../composer/steps/StepHead'
import { roleProblems, type DraftRole, type TemplateMeta, type TemplateStore } from './store'

const EXPIRY_OPTIONS = [7, 14, 30, 60, 90, 180, 365]
const ROLE_OPTIONS = [
  { value: 'signer', label: 'Signer' },
  { value: 'cc', label: 'Gets a copy' },
]
const SUGGESTIONS = ['Client', 'Landlord', 'Tenant', 'Employee', 'Manager', 'Witness']

type Pending = { kind: 'remove' | 'cc'; role: DraftRole } | null

/**
 * Template step 2 — Roles: placeholders like "Client" or "Landlord" that become real people when the
 * template is used. Same row layout as the composer's Recipients step, without emails.
 */
export function RolesStep({ store, roles, meta, fieldCount }: { store: TemplateStore; roles: DraftRole[]; meta: TemplateMeta; fieldCount: (key: string) => number }) {
  const [orderOn, setOrderOn] = useState(() => roles.some((r) => r.routingOrder !== 1))
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [pending, setPending] = useState<Pending>(null)
  const problems = roleProblems(roles)

  const add = (name = '') => {
    store.setRoles((rs) => {
      const used = rs.filter((r) => r.role === 'signer').map((r) => r.colorIndex)
      const maxOrder = rs.reduce((m, r) => Math.max(m, r.routingOrder), 0)
      return [...rs, { key: tempKey(), name, role: 'signer', routingOrder: orderOn ? maxOrder + 1 : 1, colorIndex: nextColorIndex(used) }]
    })
    if (!name)
      requestAnimationFrame(() => {
        const inputs = document.querySelectorAll<HTMLInputElement>('.qsc-recipient-row input[data-name]')
        inputs[inputs.length - 1]?.focus()
      })
  }
  const patch = (key: string, p: Partial<DraftRole>) => store.setRoles((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))
  const removeNow = (key: string) => store.setRoles((rs) => rs.filter((r) => r.key !== key))
  const remove = (r: DraftRole) => (fieldCount(r.key) ? setPending({ kind: 'remove', role: r }) : removeNow(r.key))
  const setRole = (r: DraftRole, role: RecipientRole) => (role === 'cc' && fieldCount(r.key) ? setPending({ kind: 'cc', role: r }) : patch(r.key, { role }))
  const toggleOrder = (on: boolean) => {
    setOrderOn(on)
    store.setRoles((rs) => rs.map((r, i) => ({ ...r, routingOrder: on ? i + 1 : 1 })))
  }
  const move = (index: number, delta: number) =>
    store.setRoles((rs) => {
      const next = [...rs]
      const [row] = next.splice(index, 1)
      next.splice(index + delta, 0, row!)
      return next.map((r, i) => ({ ...r, routingOrder: i + 1 }))
    })

  const taken = new Set(roles.map((r) => r.name.trim().toLowerCase()))
  const suggestions = SUGGESTIONS.filter((s) => !taken.has(s.toLowerCase())).slice(0, 3)
  const pendingName = pending?.role.name || 'This role'
  const pendingFields = pending ? plural(fieldCount(pending.role.key), 'placed field') : ''

  return (
    <div className="qsc-step-page qsc-recipients qst-roles-step">
      <StepHead
        index={1}
        total={3}
        title="Who signs this template?"
        lede="Add a role for each person, like Client or Landlord. You choose the real people each time you use the template."
      />

      <Switch
        checked={orderOn}
        onCheckedChange={toggleOrder}
        label="Set signing order"
        description={orderOn ? 'Roles with the same number sign at the same time. The next number is invited when they’ve all signed.' : 'Off: everyone can sign at the same time.'}
        className="qsc-order-switch"
      />

      <ol className="qsc-recipient-list">
        {roles.map((r, i) => {
          const err = touched.has(r.key) || problems.get(r.key)?.startsWith('Each') ? problems.get(r.key) : undefined
          const who = r.name.trim() || `role ${i + 1}`
          return (
            <li key={r.key} className={`qsc-recipient-row qst-role-row${orderOn ? ' ordered' : ''}`}>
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
                      <IconButton label="Move down" disabled={i === roles.length - 1} onClick={() => move(i, 1)} tooltipPlacement="right">
                        <ArrowDown size={14} aria-hidden />
                      </IconButton>
                    </div>
                  </div>
                )}
                <span className="qsc-recipient-color" title={r.role === 'cc' ? 'Gets a copy: no fields' : 'Field colour'}>
                  {r.role === 'signer' ? <RecipientDot colorIndex={r.colorIndex} /> : <span className="qsc-dot-none" aria-hidden />}
                </span>
                <TextField
                  data-name
                  label="Role name"
                  hideLabel
                  fieldClassName="qst-role-name"
                  placeholder="Role, e.g. Client"
                  autoComplete="off"
                  maxLength={100}
                  value={r.name}
                  error={err}
                  onChange={(e) => patch(r.key, { name: e.target.value })}
                  onBlur={() => setTouched((t) => new Set(t).add(r.key))}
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
                  <IconButton label={`Remove ${who}`} onClick={() => remove(r)}>
                    <Trash size={16} aria-hidden />
                  </IconButton>
                </span>
              </div>
            </li>
          )
        })}
      </ol>

      {roles.length === 0 && <p className="qsc-empty-line">No roles yet. Add one for each person who signs or gets a copy.</p>}

      <div className="qsc-add-row">
        <Button leadingIcon={<Plus size={16} aria-hidden />} onClick={() => add()}>
          Add role
        </Button>
        {suggestions.map((s) => (
          <Button key={s} variant="subtle" onClick={() => add(s)}>
            {s}
          </Button>
        ))}
      </div>

      <section className="qsc-message" aria-labelledby="qst-message-title">
        <h2 id="qst-message-title" className="qsx-overline">
          Default message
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
          placeholder="A note for everyone the envelope goes to (optional). You can change it each time."
          onChange={(e) => store.setMeta({ message: e.target.value })}
        />
        <Select
          label="Expires"
          fieldClassName="qsc-expiry"
          hint="Unsigned envelopes stop accepting signatures after this."
          value={meta.expiryDays === null ? '' : String(meta.expiryDays)}
          options={[
            { value: '', label: 'Workspace default' },
            ...[...new Set([...EXPIRY_OPTIONS, ...(meta.expiryDays === null ? [] : [meta.expiryDays])])]
              .sort((a, b) => a - b)
              .map((d) => ({ value: String(d), label: `in ${d} days` })),
          ]}
          onChange={(e) => store.setMeta({ expiryDays: e.target.value ? Number(e.target.value) : null })}
        />
      </section>

      <ConfirmDialog
        open={!!pending}
        title={pending?.kind === 'cc' ? `Change ${pendingName} to “Gets a copy”?` : `Remove ${pendingName}?`}
        body={pending?.kind === 'cc' ? `People who get a copy don’t sign, so the role’s ${pendingFields} will be removed.` : `The role’s ${pendingFields} will be removed too.`}
        confirmLabel={pending?.kind === 'cc' ? 'Change role' : 'Remove role'}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return
          if (pending.kind === 'cc') patch(pending.role.key, { role: 'cc' })
          else removeNow(pending.role.key)
          setPending(null)
        }}
      />
    </div>
  )
}
