import type { FeatureKey } from '@quillsign/core'
import { AppWindow, KeyRound, MessageSquareLock } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { unlockHint } from '../../../app/edition'
import { isApiClientError } from '../../../lib/api'
import { useEntitlements } from '../../../lib/session'
import { Button, PlanBadge, Switch, TextField } from '../../../ui'
import { Badge } from '../Badge'
import { Disclosure } from '../Disclosure'
import type { DraftRecipient } from '../model'
import type { SmsController } from './useSms'

export interface RecipientAdvancedProps {
  recipient: DraftRecipient
  who: string
  /** Patch the draft row (auto-saved). */
  patch: (p: Partial<DraftRecipient>) => void
  /** Saves pending recipient edits and returns this row's server id (SMS and embedded need it). */
  ensureId: () => Promise<string>
  sms: SmsController
  setEmbedded: (recipientId: string, embedded: boolean) => Promise<void>
}

const hasCode = (r: DraftRecipient) => (r.hasAccessCode && r.accessCode !== null) || (typeof r.accessCode === 'string' && r.accessCode.length >= 4)

/**
 * Per-recipient advanced options under a collapsed "Advanced" disclosure (§1.4 progressive
 * disclosure): access code (community), text-message code (ee sms_verification, task #127) and
 * signing inside the sender's app (ee embedded_signing, task #160). Commercial options stay
 * visible when locked: disabled Switch + PlanBadge + plans link (decision design:locked-features).
 */
export function RecipientAdvanced({ recipient: r, who, patch, ensureId, sms, setEmbedded }: RecipientAdvancedProps) {
  const signer = r.role === 'signer'
  const setting = signer ? sms.settingFor(r.id) : null
  const embedded = signer && r.delivery === 'embedded'
  const code = hasCode(r)
  const summary = [code && 'Access code', setting && 'Text-message code', embedded && 'Signs in your app'].filter(Boolean) as string[]

  return (
    <Disclosure
      className="qsc-advanced"
      label="Advanced"
      summary={summary.length ? summary.map((s) => <Badge key={s}>{s}</Badge>) : <span className="qsc-muted">Access code{signer ? ', text-message code, in-app signing' : ''}</span>}
    >
      <div className="qsc-option-group">
        <AccessCodeOption r={r} who={who} patch={patch} />
        {signer && sms.available && <SmsOption r={r} who={who} ensureId={ensureId} sms={sms} />}
        {signer && <EmbeddedOption r={r} ensureId={ensureId} setEmbedded={setEmbedded} />}
      </div>
    </Disclosure>
  )
}

function Option({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="qsc-option">
      <span className="qsc-option-icon" aria-hidden>
        {icon}
      </span>
      <div className="qsc-option-main">{children}</div>
    </div>
  )
}

function AccessCodeOption({ r, who, patch }: { r: DraftRecipient; who: string; patch: (p: Partial<DraftRecipient>) => void }) {
  // The code being typed stays local, so auto-save never resets the input.
  const [typing, setTyping] = useState<string | null>(null)
  const on = hasCode(r) || typing !== null
  return (
    <Option icon={<KeyRound size={16} />}>
      <Switch
        className="qsc-option-switch"
        checked={on}
        onCheckedChange={(next) => {
          if (next) setTyping('')
          else {
            setTyping(null)
            patch({ accessCode: r.hasAccessCode ? null : undefined })
          }
        }}
        label="Require an access code"
        description="They enter a code you share with them yourself, by phone or in person. Never by email."
      />
      {typing !== null ? (
        <div className="qsc-option-edit">
          <TextField
            label={`Access code for ${who}`}
            hideLabel
            fieldClassName="qsc-code-input"
            value={typing}
            autoFocus
            maxLength={32}
            autoComplete="off"
            placeholder="At least 4 characters"
            error={typing.length > 0 && typing.length < 4 ? 'Use at least 4 characters.' : undefined}
            onChange={(e) => {
              const v = e.target.value
              setTyping(v)
              if (v.length >= 4) patch({ accessCode: v })
            }}
          />
          <Button
            variant="secondary"
            disabled={typing.length > 0 && typing.length < 4}
            onClick={() => {
              if (typing.length < 4 && r.accessCode !== undefined && !r.hasAccessCode) patch({ accessCode: undefined })
              setTyping(null)
            }}
          >
            Done
          </Button>
        </div>
      ) : (
        on && (
          <p className="qsc-option-state">
            Access code set.{' '}
            <Button variant="link" size="sm" onClick={() => setTyping('')}>
              Change code
            </Button>
          </p>
        )
      )}
    </Option>
  )
}

function LockedHint({ feature, title }: { feature: FeatureKey; title: string }) {
  const { data } = useEntitlements()
  const hint = unlockHint(feature, title, data)
  return (
    <p className="qsc-option-state">
      <PlanBadge plan={hint.plan} /> <span>{hint.message}</span> <Link to={hint.to}>{hint.linkLabel}</Link>
    </p>
  )
}

function SmsOption({ r, who, ensureId, sms }: { r: DraftRecipient; who: string; ensureId: () => Promise<string>; sms: SmsController }) {
  const { data: ent } = useEntitlements()
  const entitled = !!ent?.features.sms_verification
  const setting = sms.settingFor(r.id)
  const [editing, setEditing] = useState(false)
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const on = !!setting || editing

  const save = async () => {
    setBusy(true)
    setError(null)
    setFieldError(null)
    try {
      await sms.save(await ensureId(), phone)
      setEditing(false)
      setPhone('')
    } catch (err) {
      const details = isApiClientError(err) && Array.isArray(err.details) ? (err.details as { path?: string; message?: string }[]) : []
      const phoneErr = details.find((d) => d.path === 'phone')
      if (phoneErr?.message) setFieldError(phoneErr.message)
      else setError(err instanceof Error ? err.message : 'Couldn’t save the number.')
    } finally {
      setBusy(false)
    }
  }

  const turnOff = async () => {
    setEditing(false)
    setFieldError(null)
    if (!setting || !r.id) return
    setBusy(true)
    setError(null)
    try {
      await sms.remove(r.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t turn it off.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Option icon={<MessageSquareLock size={16} />}>
      <Switch
        className="qsc-option-switch"
        checked={on}
        disabled={busy || (!entitled && !setting)}
        onCheckedChange={(next) => (next ? setEditing(true) : void turnOff())}
        label="Require a text-message code"
        description="Before opening the document they enter a 6-digit code we text to their phone."
      />
      {!entitled && !setting && <LockedHint feature="sms_verification" title="Text-message codes" />}
      {editing ? (
        <div className="qsc-option-edit">
          <TextField
            label={`Mobile number for ${who}`}
            hideLabel
            fieldClassName="qsc-phone-input"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            autoFocus
            maxLength={32}
            placeholder="+1 415 555 0123"
            value={phone}
            error={fieldError ?? undefined}
            hint={fieldError ? undefined : 'Include the country code.'}
            onChange={(e) => {
              setPhone(e.target.value)
              setFieldError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && phone.trim()) void save()
            }}
          />
          <Button variant="secondary" loading={busy} disabled={!phone.trim()} onClick={() => void save()}>
            Save number
          </Button>
          {setting && (
            <Button variant="subtle" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
          )}
        </div>
      ) : (
        setting && (
          <p className="qsc-option-state">
            Texts a code to <span className="qs-tabular">{setting.phoneMasked}</span>
            {setting.locked && <Badge tone="warning">Locked</Badge>}{' '}
            <Button variant="link" size="sm" onClick={() => setEditing(true)}>
              Change number
            </Button>
          </p>
        )
      )}
      {setting?.locked && !editing && <p className="qsc-option-note">Locked after too many wrong codes. Save the number again to unlock.</p>}
      {error && (
        <p className="qsc-option-error" role="alert">
          {error}
        </p>
      )}
    </Option>
  )
}

function EmbeddedOption({ r, ensureId, setEmbedded }: { r: DraftRecipient; ensureId: () => Promise<string>; setEmbedded: (id: string, on: boolean) => Promise<void> }) {
  const { data: ent } = useEntitlements()
  const entitled = !!ent?.features.embedded_signing
  const on = r.delivery === 'embedded'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Option icon={<AppWindow size={16} />}>
      <Switch
        className="qsc-option-switch"
        checked={on}
        disabled={busy || (!entitled && !on)}
        onCheckedChange={async (next) => {
          setBusy(true)
          setError(null)
          try {
            await setEmbedded(await ensureId(), next)
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Couldn’t change how they sign.')
          } finally {
            setBusy(false)
          }
        }}
        label="Signs inside my app"
        description={
          on
            ? 'No email goes to them. Your app opens their signing session through the embedded signing API.'
            : 'Instead of an email link, your app opens the signing page for them (embedded signing).'
        }
      />
      {!entitled && !on && <LockedHint feature="embedded_signing" title="Embedded signing" />}
      {error && (
        <p className="qsc-option-error" role="alert">
          {error}
        </p>
      )}
    </Option>
  )
}
