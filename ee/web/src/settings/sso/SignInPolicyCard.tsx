import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Notice, Select, Switch, useToast } from '../community'
import { errorText, SaveFooter, SettingsCard } from '../shared'
import { saveSsoConnection, ssoKey, type SsoConnectionResponse, type SsoDefaultRole } from './api'
import { connectionInput } from './IdentityProviderCard'

const ROLE_OPTIONS: { value: SsoDefaultRole; label: string }[] = [
  { value: 'member', label: 'Member: sends and manages their own envelopes' },
  { value: 'viewer', label: 'Viewer: sees envelopes, can’t send' },
  { value: 'admin', label: 'Admin: manages members and settings' },
]

interface Policy {
  enabled: boolean
  enforce: boolean
  jitProvisioning: boolean
  defaultRole: SsoDefaultRole
}

/** Switch SSO on, require it for verified domains, and decide what happens to new people. */
export function SignInPolicyCard({ data }: { data: SsoConnectionResponse }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const c = data.connection
  const initial = useMemo<Policy>(
    () => ({ enabled: c?.enabled ?? true, enforce: c?.enforce ?? false, jitProvisioning: c?.jitProvisioning ?? true, defaultRole: c?.defaultRole ?? 'member' }),
    [c],
  )
  const [policy, setPolicy] = useState(initial)
  useEffect(() => setPolicy(initial), [initial])
  const save = useMutation({
    mutationFn: () => saveSsoConnection(connectionInput(data, policy)),
    onSuccess: (next) => {
      client.setQueryData(ssoKey, next)
      toast({ tone: 'success', message: 'Sign-in policy saved.' })
    },
  })
  const dirty = (Object.keys(policy) as (keyof Policy)[]).some((k) => policy[k] !== initial[k])
  const hasVerified = !!c?.domains.some((d) => d.verified)
  const set = <K extends keyof Policy>(k: K, v: Policy[K]) => setPolicy((p) => ({ ...p, [k]: v }))
  const disabled = !c

  return (
    <SettingsCard
      id="sso-policy"
      title="Sign-in policy"
      description="Who can use single sign-on and what happens the first time they do."
      onSubmit={() => save.mutate()}
      footer={<SaveFooter dirty={dirty} saving={save.isPending} onDiscard={() => setPolicy(initial)} disabled={disabled} />}
    >
      <div className="qse-switches">
        <Switch
          checked={policy.enabled}
          onCheckedChange={(v) => set('enabled', v)}
          disabled={disabled}
          label="Allow sign-in with single sign-on"
          description="Turn off to pause SSO without losing the connection. People fall back to their passwords."
        />
        <Switch
          checked={policy.enforce}
          onCheckedChange={(v) => set('enforce', v)}
          disabled={disabled || !hasVerified || !policy.enabled}
          label="Require single sign-on for verified domains"
          description={
            hasVerified
              ? 'Everyone with an email address at a verified domain must sign in through your identity provider. Workspace owners keep password sign-in so they can’t be locked out.'
              : 'Available once at least one domain is verified.'
          }
        />
        <Switch
          checked={policy.jitProvisioning}
          onCheckedChange={(v) => set('jitProvisioning', v)}
          disabled={disabled}
          label="Create accounts on first sign-in"
          description="New people from your verified domains join this workspace automatically. Turn off to allow only people you invite."
        />
      </div>
      <div className="qse-divider" />
      <Select
        label="Role for people who join through SSO"
        value={policy.defaultRole}
        onChange={(e) => set('defaultRole', e.target.value as SsoDefaultRole)}
        options={ROLE_OPTIONS}
        disabled={disabled || !policy.jitProvisioning}
        hint="You can change anyone’s role later in Team."
        fieldClassName="qse-field-md"
      />
      {save.isError && <Notice tone="error">{errorText(save.error)}</Notice>}
    </SettingsCard>
  )
}
