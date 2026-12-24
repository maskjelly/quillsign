import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Button, ConfirmDialog, Notice, TextField, useToast } from '../community'
import { CopyField, errorText, fieldErrors, SaveFooter, SettingsCard } from '../shared'
import { deleteSsoConnection, saveSsoConnection, ssoKey, type SsoConnectionInput, type SsoConnectionResponse } from './api'
import { ConnectionStatus } from './SsoSection'

const DEFAULT_SCOPES = 'openid email profile'

interface Draft {
  displayName: string
  issuer: string
  clientId: string
  clientSecret: string
  scopes: string
}

function draftFrom(data: SsoConnectionResponse): Draft {
  const c = data.connection
  return {
    displayName: c?.displayName ?? '',
    issuer: c?.issuer ?? '',
    clientId: c?.clientId ?? '',
    clientSecret: '',
    scopes: c?.scopes.join(' ') || DEFAULT_SCOPES,
  }
}

/** Keeps the sign-in policy as stored; only the provider fields change here. */
export function connectionInput(data: SsoConnectionResponse, patch: Partial<SsoConnectionInput>): SsoConnectionInput {
  const c = data.connection
  return {
    displayName: c?.displayName || undefined,
    issuer: c?.issuer ?? '',
    clientId: c?.clientId ?? '',
    scopes: c?.scopes,
    enabled: c?.enabled,
    enforce: c?.enforce,
    jitProvisioning: c?.jitProvisioning,
    defaultRole: c?.defaultRole,
    ...patch,
  }
}

/** OIDC provider details: redirect URI to register, issuer, client credentials. */
export function IdentityProviderCard({ data }: { data: SsoConnectionResponse }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const initial = useMemo(() => draftFrom(data), [data])
  const [draft, setDraft] = useState(initial)
  const [confirmRemove, setConfirmRemove] = useState(false)
  useEffect(() => setDraft(initial), [initial])

  const save = useMutation({
    mutationFn: () =>
      saveSsoConnection(
        connectionInput(data, {
          displayName: draft.displayName.trim() || undefined,
          issuer: draft.issuer.trim(),
          clientId: draft.clientId.trim(),
          clientSecret: draft.clientSecret || undefined,
          scopes: draft.scopes.split(/\s+/).filter(Boolean),
          // A brand-new connection starts switched on; enforcement stays off until a domain is verified.
          enabled: data.connection ? data.connection.enabled : true,
        }),
      ),
    onSuccess: (next) => {
      client.setQueryData(ssoKey, next)
      toast({ tone: 'success', message: data.connection ? 'Identity provider saved.' : 'Identity provider connected. Add your email domain next.' })
    },
  })
  const remove = useMutation({
    mutationFn: deleteSsoConnection,
    onSuccess: () => {
      setConfirmRemove(false)
      setDraft(draftFrom({ ...data, connection: null }))
      void client.invalidateQueries({ queryKey: ssoKey })
      toast({ tone: 'success', message: 'Single sign-on connection removed.' })
    },
  })

  const errors = fieldErrors(save.error)
  const dirty = (Object.keys(draft) as (keyof Draft)[]).some((k) => draft[k] !== initial[k])
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }))
  const c = data.connection
  const startUrl = c ? new URL(c.startPath, window.location.origin).toString() : null
  const otherError = save.isError && Object.keys(errors).length === 0

  return (
    <>
      <SettingsCard
        onSubmit={() => save.mutate()}
        id="sso-provider"
        title="Identity provider"
        description="Create an OpenID Connect app in your identity provider, then paste its details here."
        actions={<ConnectionStatus data={data} />}
        footer={
          <>
            {c && (
              <Button type="button" variant="danger-subtle" size="sm" onClick={() => setConfirmRemove(true)}>
                Remove connection
              </Button>
            )}
            <SaveFooter
              dirty={dirty}
              saving={save.isPending}
              onDiscard={() => setDraft(initial)}
              disabled={!data.secretKeyConfigured}
              label={c ? 'Save changes' : 'Connect provider'}
            />
          </>
        }
      >
        <div className="qse-fields">
          <CopyField label="Redirect URI" value={data.redirectUri} what="redirect URI" />
          <p className="qse-help">Register this as the sign-in redirect (callback) URI of the app in your identity provider.</p>
          <div className="qse-divider" />
          <TextField label="Issuer URL" type="url" placeholder="https://login.example.com" value={draft.issuer} onChange={set('issuer')} error={errors.issuer} hint="We read the provider’s settings from /.well-known/openid-configuration at this address." autoComplete="off" spellCheck={false} />
          <div className="qse-grid-2">
            <TextField label="Client ID" value={draft.clientId} onChange={set('clientId')} error={errors.clientId} autoComplete="off" spellCheck={false} className="qse-mono-input" />
            <TextField
              label="Client secret"
              type="password"
              revealable
              value={draft.clientSecret}
              onChange={set('clientSecret')}
              error={errors.clientSecret}
              placeholder={c?.hasClientSecret ? '••••••••••••  stored' : ''}
              hint={c?.hasClientSecret ? 'Leave blank to keep the stored secret.' : 'Stored encrypted. It is never shown again.'}
              autoComplete="new-password"
            />
          </div>
          <div className="qse-grid-2">
            <TextField label={<>Button label <span className="qse-optional">(optional)</span></>} placeholder="Acme SSO" value={draft.displayName} onChange={set('displayName')} error={errors.displayName} hint="Shown on the sign-in page: “Continue with Acme SSO”." maxLength={80} />
            <TextField label="Scopes" value={draft.scopes} onChange={set('scopes')} error={errors.scopes ?? errors['scopes.0']} hint="Separated by spaces. openid and email are required." spellCheck={false} className="qse-mono-input" />
          </div>
          {otherError && <Notice tone="error">{errorText(save.error)}</Notice>}
          {startUrl && (
            <>
              <div className="qse-divider" />
              <CopyField label="Sign-in link" value={startUrl} what="sign-in link" />
              <p className="qse-help">Use it for a bookmark or your identity provider’s app tile: it starts single sign-on directly.</p>
            </>
          )}
        </div>
      </SettingsCard>
      <ConfirmDialog
        open={confirmRemove}
        title="Remove the single sign-on connection?"
        body="People in your domains go back to signing in with a password. Verified domains are released."
        confirmLabel="Remove connection"
        tone="danger"
        onConfirm={() => remove.mutateAsync()}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  )
}
