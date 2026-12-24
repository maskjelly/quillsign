import { useEffect, useState } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { getThemePreference, setThemePreference, type ThemePreference } from '../../../app/theme'
import { isApiClientError, resendVerifyEmail, updateMe } from '../../../lib/api'
import { useSession } from '../../../lib/session'
import { AdminSetupNotice } from '../../auth/AdminSetupNotice'
import { Button, Notice, SegmentedControl, TextField, useToast } from '../../../ui'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { SaveFooter, SettingsCard, SettingsRow } from '../kit'
import { Tag } from '../devkit'
import { DeleteAccountCard, ExportDataCard } from './profile-privacy'

function ProfileSection() {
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
      <AdminSetupNotice />
      <SettingsCard
        title="Your details"
        description="Your name is shown to the people you send envelopes to and on certificates of completion."
        onSubmit={() => dirty && void save()}
        footer={<SaveFooter dirty={dirty} saving={saving} onDiscard={() => setName(user.name)} />}
      >
        <div className="qs-set-fields">
          <TextField label="Name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} error={error} maxLength={120} />
          <TextField
            label="Email"
            type="email"
            value={user.email}
            readOnly
            hint="Your sign-in email. Contact your administrator to change it."
            trailing={user.emailVerified ? <Tag tone="success">Verified</Tag> : <Tag tone="warning">Not verified</Tag>}
          />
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
      </SettingsCard>

      <SettingsCard title="Appearance" description="Applies to Quillsign on this device. Documents always show on white.">
        <SettingsRow label="Theme">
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
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="Time zone" description="Dates and times in the app use your browser’s time zone. Audit trails also show UTC.">
        <dl className="qs-set-kv">
          <dt>Times are shown in</dt>
          <dd>
            <strong>{tz}</strong> <span className="qs-set-muted">(from this browser)</span>
          </dd>
        </dl>
      </SettingsCard>

      <ExportDataCard />
      <DeleteAccountCard />
    </>
  )
}

export const section = defineSettingsSection({ ...META.profile, component: ProfileSection })
