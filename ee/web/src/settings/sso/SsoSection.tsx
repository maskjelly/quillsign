import { useQuery } from '@tanstack/react-query'
import { CircleCheck, CircleDashed, CircleSlash } from 'lucide-react'
import { FeatureGate, Notice, Skeleton } from '../community'
import { AdminOnlyNotice, errorText, Tag, useActiveWorkspace } from '../shared'
import { getSsoConnection, ssoKey, type SsoConnectionResponse } from './api'
import { DomainsCard } from './DomainsCard'
import { IdentityProviderCard } from './IdentityProviderCard'
import { SignInPolicyCard } from './SignInPolicyCard'

/** Settings > Single sign-on (task #151, decision commercial:sso-api). Registered by sso.section.tsx. */
export function SsoSection() {
  const { isAdmin, isTeam } = useActiveWorkspace()
  return (
    <FeatureGate feature="sso" title="Single sign-on" description="Connect an OpenID Connect provider, verify your email domains and require SSO for everyone in them.">
        {!isTeam ? (
          <Notice tone="info" title="Single sign-on is set up on a team workspace">
            Switch to your team workspace (or create one) to connect an identity provider. Personal workspaces always use password sign-in.
          </Notice>
        ) : !isAdmin ? (
          <AdminOnlyNotice what="single sign-on" />
        ) : (
          <SsoSettings />
        )}
    </FeatureGate>
  )
}

function SsoSettings() {
  const query = useQuery({ queryKey: ssoKey, queryFn: getSsoConnection })
  if (query.isPending)
    return (
      <div className="qse-stack" aria-busy="true">
        <Skeleton height={260} radius={8} />
        <Skeleton height={160} radius={8} />
      </div>
    )
  if (query.isError) return <Notice tone="error" title="Couldn’t load single sign-on">{errorText(query.error)}</Notice>
  const data = query.data
  return (
    <div className="qse-stack">
      {!data.secretKeyConfigured && (
        <Notice tone="warning" title="Server setup needed before you can save">
          The server has no encryption key for client secrets. Ask your administrator to set <code>QUILLSIGN_SSO_SECRET_KEY</code> and restart Quillsign.
        </Notice>
      )}
      <IdentityProviderCard data={data} />
      <DomainsCard data={data} />
      <SignInPolicyCard data={data} />
    </div>
  )
}

/** Connection status for card headers. */
export function ConnectionStatus({ data }: { data: SsoConnectionResponse }) {
  const c = data.connection
  if (!c) return <Tag icon={<CircleDashed size={14} aria-hidden />}>Not set up</Tag>
  if (!c.enabled) return <Tag tone="warning" icon={<CircleSlash size={14} aria-hidden />}>Turned off</Tag>
  if (!c.domains.some((d) => d.verified)) return <Tag tone="warning" icon={<CircleDashed size={14} aria-hidden />}>Needs a verified domain</Tag>
  return <Tag tone="success" icon={<CircleCheck size={14} aria-hidden />}>Active</Tag>
}
