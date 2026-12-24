import { useState } from 'react'
import { useNavigate } from 'react-router'
import { settingsPath } from '../../../app/routes'
import { changePassword, isApiClientError } from '../../../lib/api'
import { useSession } from '../../../lib/session'
import { Button, LinkButton, TextField, useToast } from '../../../ui'
import { fieldErrors, PASSWORD_MIN } from '../../auth/authUtils'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { SaveFooter, SettingsCard } from '../kit'
import { SETTINGS_SECTIONS } from '../registry'

function SecuritySection() {
  const { signOut } = useSession()
  const navigate = useNavigate()
  const sso = SETTINGS_SECTIONS.find((s) => s.id === 'sso')
  return (
    <>
      <ChangePasswordCard />
      <SettingsCard
        title="This device"
        description="Sign out here when you’re done on a shared computer."
        footer={
          <Button size="sm" onClick={() => void signOut().finally(() => navigate('/login', { replace: true }))}>
            Sign out
          </Button>
        }
      >
        <p className="qs-set-rolenote">You’re signed in on this browser. Signing out ends this session only.</p>
      </SettingsCard>
      {sso && (
        <SettingsCard
          title="Single sign-on"
          description="Let people sign in with your identity provider (SAML) and manage accounts with SCIM."
          footer={
            <LinkButton size="sm" to={settingsPath(sso.id)}>
              Open single sign-on settings
            </LinkButton>
          }
        >
          <p className="qs-set-rolenote">Configured per workspace by owners and admins.</p>
        </SettingsCard>
      )}
    </>
  )
}

function ChangePasswordCard() {
  const { toast } = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const local: Record<string, string> = {}
    if (!current) local.currentPassword = 'Enter your current password.'
    if (next.length < PASSWORD_MIN) local.newPassword = `Use at least ${PASSWORD_MIN} characters.`
    setErrors(local)
    if (Object.keys(local).length) return
    setBusy(true)
    try {
      await changePassword({ currentPassword: current, newPassword: next })
      setCurrent('')
      setNext('')
      toast({ tone: 'success', message: 'Password changed.' })
    } catch (err) {
      if (isApiClientError(err, 'unauthenticated') || isApiClientError(err, 'forbidden')) setErrors({ currentPassword: 'That isn’t your current password.' })
      else if (isApiClientError(err, 'validation_failed')) setErrors(fieldErrors(err))
      else toast({ tone: 'error', message: isApiClientError(err) ? err.message : 'Couldn’t change your password. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  const dirty = !!current || !!next
  return (
    <SettingsCard
      title="Password"
      description="Changing your password signs you out everywhere else."
      onSubmit={() => void submit()}
      footer={
        <SaveFooter
          dirty={dirty}
          saving={busy}
          label="Change password"
          onDiscard={() => {
            setCurrent('')
            setNext('')
            setErrors({})
          }}
        />
      }
    >
      <div className="qs-set-fields">
        <TextField label="Current password" type="password" revealable autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.currentPassword} />
        <TextField
          label="New password"
          type="password"
          revealable
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={errors.newPassword}
          hint={errors.newPassword ? undefined : `At least ${PASSWORD_MIN} characters.`}
          maxLength={256}
        />
      </div>
    </SettingsCard>
  )
}

export const section = defineSettingsSection({ ...META.security, component: SecuritySection })
