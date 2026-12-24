import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FeatureGate } from '../../../app/FeatureGate'
import { Logo } from '../../../app/Logo'
import { deleteBrandingLogo, getBranding, isApiClientError, updateBranding, uploadBrandingLogo } from '../../../lib/api'
import { useFeature } from '../../../lib/session'
import { Button, Dropzone, Notice, PlanBadge, Switch, TextField, useToast } from '../../../ui'
import { guardAccent } from '../contrast'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { SaveFooter, SettingsCard, SettingsRow } from '../kit'

const brandingKey = ['ee', 'branding'] as const

/**
 * The Quillsign default accent, read from the design tokens (--qs-blue-600 is the accent primitive and the
 * same in light and dark; signer pages are always light) so it can never drift from the brand.
 */
function useDefaultAccent(): string {
  return useMemo(() => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--qs-blue-600').trim()
    return guardAccent(raw)?.hex ?? raw
  }, [])
}

/** Commercial (Pro): logo + accent colour for signer pages and emails (DESIGN.md §6). */
function BrandingSection() {
  return (
    <FeatureGate feature="branding" title="Branding" description="Put your logo and colour on the pages and emails your signers see.">
      <BrandingForm />
    </FeatureGate>
  )
}

function BrandingForm() {
  const branding = useFeature('branding')
  const whiteLabel = useFeature('white_label')
  const client = useQueryClient()
  const { toast } = useToast()
  const defaultAccent = useDefaultAccent()
  const query = useQuery({ queryKey: brandingKey, queryFn: getBranding, enabled: branding.enabled })
  const saved = query.data?.accentColor ?? defaultAccent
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
      client.setQueryData(brandingKey, await updateBranding({ accentColor: guard.hex.toLowerCase() === defaultAccent.toLowerCase() ? null : guard.hex }))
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
    } catch (err) {
      toast({ tone: 'error', message: isApiClientError(err) ? err.message : 'Couldn’t remove the logo. Try again.' })
    } finally {
      setLogoBusy(false)
    }
  }

  const logoUrl = query.data?.logoUrl ?? null
  const previewAccent = guard?.hex ?? defaultAccent

  return (
    <>
      {query.isError && <Notice tone="error">We couldn’t load your branding. Try again in a moment.</Notice>}
      <SettingsCard
        title="Logo"
        description="PNG or JPEG, at most 1 MB. Shown up to 32px tall on signer pages and 40px in emails."
        footer={
          logoUrl ? (
            <Button size="sm" variant="subtle" onClick={() => void removeLogo()} loading={logoBusy}>
              Remove logo
            </Button>
          ) : undefined
        }
      >
        {logoUrl ? (
          <div className="qs-set-logo qs-on-page">
            <img src={logoUrl} alt="Your logo" />
          </div>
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
      </SettingsCard>

      <SettingsCard
        title="Accent colour"
        description="Buttons and highlights on signer pages and emails. Status colours and the consent text never change."
        onSubmit={() => dirty && void save()}
        footer={<SaveFooter dirty={dirty} saving={saving} onDiscard={() => setAccent(saved)} disabled={!guard || !branding.enabled} />}
      >
        <SettingsRow label="Colour" hint="White text on this colour must reach 4.5:1; we darken it slightly if needed.">
          <div className="qs-set-color">
            <input type="color" aria-label="Pick accent colour" value={guard?.hex ?? defaultAccent} onChange={(e) => setAccent(e.target.value)} className="qs-set-color__swatch" />
            <TextField
              label="Hex colour"
              hideLabel
              value={accent}
              onChange={(e) => setAccent(e.target.value)}
              maxLength={7}
              error={guard ? undefined : `Enter a colour like ${defaultAccent}.`}
              className="qs-set-color__hex"
            />
            <Button variant="subtle" size="sm" onClick={() => setAccent(defaultAccent)} disabled={accent.toLowerCase() === defaultAccent.toLowerCase()}>
              Reset to Quillsign blue
            </Button>
          </div>
        </SettingsRow>
        {guard?.adjusted && (
          <Notice tone="info">
            White text on {accent} is hard to read, so we’ll use the slightly darker <code className="qs-set-mono">{guard.hex}</code> (contrast {guard.ratio.toFixed(1)}:1).
          </Notice>
        )}
        <div className="qs-set-preview qs-on-page" style={{ ['--qs-accent' as string]: previewAccent }} aria-label="Preview of the signing page" role="img">
          <div className="qs-set-preview__bar">
            {logoUrl ? <img src={logoUrl} alt="" /> : <Logo />}
            <span className="qs-set-preview__title">Lease renewal 2027 (example)</span>
          </div>
          <div className="qs-set-preview__body">
            <p>Dana Okafor sent you a document to sign.</p>
            <span className="qs-set-preview__btn" style={{ background: previewAccent }}>
              Start signing
            </span>
          </div>
          {!whiteLabel.enabled && <p className="qs-set-preview__foot">Secured by Quillsign</p>}
        </div>
      </SettingsCard>

      <SettingsCard title="White label" description="Hide Quillsign branding from signer pages and emails.">
        {/* No toggle API: white label follows the entitlement, so the switch reports it rather than controls it. */}
        <Switch
          checked={whiteLabel.enabled}
          onCheckedChange={() => undefined}
          disabled
          label={
            <>
              Remove “Secured by Quillsign” <PlanBadge plan="Enterprise" locked={!whiteLabel.enabled} />
            </>
          }
          description={whiteLabel.enabled ? 'On for your plan. Signers see only your logo and colour.' : 'Signers see only your logo and colour.'}
        />
      </SettingsCard>
    </>
  )
}

export const section = defineSettingsSection({ ...META.branding, component: BrandingSection })
