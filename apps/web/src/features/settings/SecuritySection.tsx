import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { FeatureGate } from '../../app/FeatureGate'
import { changePassword, isApiClientError } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Card, Switch, TextField, useToast } from '../../ui'
import { fieldErrors, PASSWORD_MIN } from '../auth/authUtils'
import { SectionHeader, SettingsGroup } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'security')!

export function SecuritySection() {
  const { signOut } = useSession()
  const navigate = useNavigate()
  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      <SettingsGroup title="Password">
        <ChangePasswordForm />
      </SettingsGroup>
      <SettingsGroup title="This device" description="Sign out here when you’re done on a shared computer.">
        <Button onClick={() => void signOut().finally(() => navigate('/login', { replace: true }))}>Sign out</Button>
      </SettingsGroup>
      <SettingsGroup title="Single sign-on">
        <FeatureGate feature="sso" title="Single sign-on (SAML) and SCIM" description="Let people sign in with your identity provider and manage accounts automatically.">
          <Card>
            <div className="qs-stack">
              <TextField label="SAML metadata URL" placeholder="https://idp.example.com/metadata.xml" />
              <Switch checked={false} onCheckedChange={() => undefined} label="Require single sign-on" description="Everyone in this workspace signs in through your identity provider." />
              <Switch checked={false} onCheckedChange={() => undefined} label="SCIM provisioning" description="Create and remove members from your directory." />
            </div>
          </Card>
        </FeatureGate>
      </SettingsGroup>
    </>
  )
}

function ChangePasswordForm() {
  const { toast } = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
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

  return (
    <form className="qs-settings__fields" onSubmit={submit} noValidate>
      <TextField label="Current password" type="password" revealable autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.currentPassword} />
      <TextField label="New password" type="password" revealable autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} error={errors.newPassword} hint={errors.newPassword ? undefined : `At least ${PASSWORD_MIN} characters.`} maxLength={256} />
      <div>
        <Button type="submit" variant="primary" loading={busy}>
          Change password
        </Button>
      </div>
    </form>
  )
}
