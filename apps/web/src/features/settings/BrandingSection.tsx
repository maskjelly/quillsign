import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FeatureGate } from '../../app/FeatureGate'
import { Logo } from '../../app/Logo'
import { deleteBrandingLogo, getBranding, isApiClientError, updateBranding, uploadBrandingLogo } from '../../lib/api'
import { useFeature } from '../../lib/session'
import { Button, Card, Dropzone, Notice, PlanBadge, Switch, TextField, useToast } from '../../ui'
import { guardAccent } from './contrast'
import { SectionHeader, SettingsGroup } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'branding')!
const DEFAULT_ACCENT = '#1c2f8f'
const brandingKey = ['ee', 'branding'] as const

/** Commercial (Pro): logo + accent colour for signer pages and emails (DESIGN.md §6, task #11 backend). */
export function BrandingSection() {
  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      <FeatureGate feature="branding" title="Branding" description="Put your logo and colour on the pages and emails your signers see.">
        <BrandingForm />
      </FeatureGate>
    </>
  )
}

function BrandingForm() {
  const branding = useFeature('branding')
  const whiteLabel = useFeature('white_label')
  const client = useQueryClient()
  const { toast } = useToast()
  const query = useQuery({ queryKey: brandingKey, queryFn: getBranding, enabled: branding.enabled })
  const saved = query.data?.accentColor ?? DEFAULT_ACCENT
  const [accent, setAccent] = useState(saved)
  const [saving, setSaving] = useState(false)
  const [logoBusy, setLogoBusy] = useState(false)
  const [logoError, setLogoError] = useState<string | null>(null)
  useEffect(() => setAccent(saved), [saved])

  const guard = guardAccent(accent)
  const dirty = accent.toLowerCase() !== saved.toLowerCase()

  const save = async () => {
    if (!guard) return
    setSaving(true)
    try {
      client.setQueryData(brandingKey, await updateBranding({ accentColor: accent.toLowerCase() === DEFAULT_ACCENT ? null : guard.hex }))
      toast({ tone: 'success', message: 'Branding saved. Signers see it on their next visit.' })
    } catch (err) {
      toast({ tone: 'error', message: isApiClientError(err) ? (err.status === 403 ? 'Only workspace owners and admins can change branding.' : err.message) : 'Couldn’t save branding. Try again.' })
    } finally {
      setSaving(false)
    }
  }

  const upload = async (file: File) => {
    setLogoError(null)
    if (!/^image\/(png|jpeg)$/.test(file.type)) {
      setLogoError('Use a PNG or JPEG file.')
      return
    }
    if (file.size > 1024 * 1024) {
      setLogoError('Logos must be 1 MB or smaller.')
      return
    }
    setLogoBusy(true)
    try {
      client.setQueryData(brandingKey, await uploadBrandingLogo(file, file.name))
    } catch (err) {
      setLogoError(isApiClientError(err) ? err.message : 'Couldn’t upload that logo. Try again.')
    } finally {
      setLogoBusy(false)
    }
  }

  const removeLogo = async () => {
    setLogoBusy(true)
    try {
      client.setQueryData(brandingKey, await deleteBrandingLogo())
    } finally {
      setLogoBusy(false)
    }
  }

  const logoUrl = query.data?.logoUrl ?? null
  const previewAccent = guard?.hex ?? DEFAULT_ACCENT

  return (
    <>
      {query.isError && <Notice tone="error">We couldn’t load your branding. Try again in a moment.</Notice>}
      <SettingsGroup title="Logo" description="PNG or JPEG, at most 1 MB. Shown up to 32px tall on signer pages and 40px in emails.">
        {logoUrl ? (
          <Card>
            <div className="qs-settings__logo-row">
              <img src={logoUrl} alt="Your logo" className="qs-settings__logo" />
              <Button size="sm" onClick={() => void removeLogo()} loading={logoBusy}>
                Remove logo
              </Button>
            </div>
          </Card>
        ) : (
          <Dropzone
            variant="compact"
            accept="image/png,image/jpeg"
            title={logoBusy ? 'Uploading…' : 'Drop your logo here'}
            hint="or click to choose a PNG or JPEG"
            onFiles={(f) => f[0] && void upload(f[0])}
            error={logoError}
            disabled={logoBusy}
          />
        )}
      </SettingsGroup>

      <SettingsGroup title="Accent colour" description="Used for buttons and highlights on signer pages and emails. Status colours and the consent text never change.">
        <div className="qs-settings__color-row">
          <input type="color" aria-label="Pick accent colour" value={guard?.hex ?? DEFAULT_ACCENT} onChange={(e) => setAccent(e.target.value)} className="qs-settings__swatch" />
          <TextField label="Hex colour" hideLabel value={accent} onChange={(e) => setAccent(e.target.value)} maxLength={7} error={guard ? undefined : 'Enter a colour like #1c2f8f.'} className="qs-settings__hex" />
          <Button variant="subtle" size="sm" onClick={() => setAccent(DEFAULT_ACCENT)}>
            Use Quillsign ink
          </Button>
        </div>
        {guard?.adjusted && (
          <Notice tone="info">
            White text on {accent} is hard to read, so we’ll use the slightly darker <code>{guard.hex}</code> (contrast {guard.ratio.toFixed(1)}:1).
          </Notice>
        )}
      </SettingsGroup>

      <SettingsGroup title="Preview" description="The top of the signing page your signers see.">
        <div className="qs-settings__preview qs-on-page" style={{ ['--qs-accent' as string]: previewAccent }}>
          <div className="qs-settings__preview-bar">
            {logoUrl ? <img src={logoUrl} alt="" /> : <Logo />}
            <span>Lease renewal 2027 (example)</span>
          </div>
          <div className="qs-settings__preview-body">
            <p>Dana Okafor sent you a document to sign.</p>
            <span className="qs-settings__preview-btn" style={{ background: previewAccent }}>
              Start signing
            </span>
          </div>
          {!whiteLabel.enabled && <p className="qs-settings__preview-foot">Secured by Quillsign</p>}
        </div>
      </SettingsGroup>

      <SettingsGroup title="White label">
        <div className="qs-settings__row">
          <Switch
            checked={false}
            onCheckedChange={() => undefined}
            disabled
            label={
              <>
                Remove “Secured by Quillsign” <PlanBadge plan="Enterprise" locked={!whiteLabel.enabled} />
              </>
            }
            description="Hide Quillsign branding from signer pages and emails."
          />
        </div>
      </SettingsGroup>

      {dirty && (
        <div className="qs-settings__savebar" role="region" aria-label="Unsaved changes">
          <span>You have unsaved changes.</span>
          <Button onClick={() => setAccent(saved)} disabled={saving}>
            Discard
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!guard || !branding.enabled}>
            Save changes
          </Button>
        </div>
      )}
    </>
  )
}
