import { useEffect, useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { getThemePreference, setThemePreference, type ThemePreference } from '../../app/theme'
import { isApiClientError, resendVerifyEmail, updateMe } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, KeyValueList, Notice, SegmentedControl, TextField, useToast } from '../../ui'
import { SectionHeader, SettingsGroup } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'profile')!

export function ProfileSection() {
  const { session, setSession } = useSession()
  const { toast } = useToast()
  const user = session!.user
  const [name, setName] = useState(user.name)
  const [error, setError] = useState<string | undefined>()
  const [saving, setSaving] = useState(false)
  const [theme, setTheme] = useState<ThemePreference>(getThemePreference())
  const [resent, setResent] = useState(false)
  useEffect(() => setName(user.name), [user.name])

  const dirty = name.trim() !== user.name
  const save = async () => {
    if (!name.trim()) {
      setError('Enter your name.')
      return
    }
    setSaving(true)
    setError(undefined)
    try {
      setSession(await updateMe({ name: name.trim() }))
      toast({ tone: 'success', message: 'Profile saved.' })
    } catch (err) {
      setError(isApiClientError(err) ? err.message : 'Couldn’t save. Try again.')
    } finally {
      setSaving(false)
    }
  }

  const resend = async () => {
    try {
      await resendVerifyEmail()
      setResent(true)
    } catch (err) {
      toast({ tone: 'error', message: isApiClientError(err, 'rate_limited') ? 'Wait a minute before asking for another link.' : 'Couldn’t send the link. Try again.' })
    }
  }

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone

  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (dirty) void save()
        }}
      >
        <SettingsGroup title="About you">
          <div className="qs-settings__fields">
            <TextField label="Name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={error} maxLength={120} hint="Shown to people you send envelopes to." />
            <TextField label="Email" type="email" value={user.email} readOnly hint="Your sign-in email. Contact your administrator to change it." />
          </div>
          {!user.emailVerified && (
            <Notice
              tone="warning"
              title="Verify your email to send envelopes"
              action={
                !resent && (
                  <Button size="sm" onClick={() => void resend()}>
                    Send link again
                  </Button>
                )
              }
            >
              {resent ? `We sent a new link to ${user.email}.` : `We sent a link to ${user.email} when you signed up.`}
            </Notice>
          )}
        </SettingsGroup>
        {dirty && (
          <div className="qs-settings__savebar" role="region" aria-label="Unsaved changes">
            <span>You have unsaved changes.</span>
            <Button variant="secondary" onClick={() => setName(user.name)} disabled={saving}>
              Discard
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              Save changes
            </Button>
          </div>
        )}
      </form>

      <SettingsGroup title="Appearance" description="Applies to the Quillsign app on this device. Documents always show on white.">
        <SegmentedControl
          label="Theme"
          value={theme}
          onChange={(v) => {
            setTheme(v)
            setThemePreference(v)
          }}
          options={[
            { value: 'light', label: 'Light', icon: <Sun aria-hidden /> },
            { value: 'dark', label: 'Dark', icon: <Moon aria-hidden /> },
            { value: 'system', label: 'System', icon: <Monitor aria-hidden /> },
          ]}
        />
      </SettingsGroup>

      <SettingsGroup title="Time zone">
        <KeyValueList items={[{ label: 'Times are shown in', value: `${tz} (from this browser)` }]} />
      </SettingsGroup>
    </>
  )
}
