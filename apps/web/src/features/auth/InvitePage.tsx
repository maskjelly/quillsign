import { useEffect, useRef, useState } from 'react'
import type { InvitationPreview } from '@quillsign/core'
import { useQuery } from '@tanstack/react-query'
import { Ban, CircleCheck, Link2Off, TimerOff, UserRoundX } from 'lucide-react'
import { useNavigate } from 'react-router'
import { isApiClientError } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, formatDate, LinkButton, Notice, Skeleton, useToast } from '../../ui'
import { acceptInvitation, previewInvitation } from './authApi'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage } from './authUtils'
import { clearPendingInvite, INVITE_PATH, readPendingInvite, savePendingInvite } from './inviteStore'

// /invite?token=… from a team invitation email (task #124, decision commercial:teams-api).

const ROLE: Record<InvitationPreview['role'], { label: string; does: string }> = {
  admin: { label: 'Admin', does: 'Invite people and manage the workspace' },
  member: { label: 'Member', does: 'Send and manage envelopes' },
  viewer: { label: 'Viewer', does: 'See envelopes, read-only' },
}

/** Reads the token once, then removes it from the address bar and history (never logged or shared). */
function useInviteToken(): string | null {
  const [token] = useState(() => {
    const url = new URL(window.location.href)
    const fromUrl = url.searchParams.get('token')
    if (fromUrl) {
      const pending = readPendingInvite()
      savePendingInvite({ token: fromUrl, ...(pending?.token === fromUrl ? pending : {}) })
      url.searchParams.delete('token')
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
      return fromUrl
    }
    return readPendingInvite()?.token ?? null
  })
  return token
}

function monogram(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || 'Q'
}

export default function InvitePage() {
  const token = useInviteToken()
  const { session, isLoading: sessionLoading, setSession, signOut } = useSession()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [acceptError, setAcceptError] = useState<string | null>(null)
  const [accepting, setAccepting] = useState(false)
  const autoTried = useRef(false)

  const preview = useQuery({
    queryKey: ['invitation-preview', token],
    queryFn: () => previewInvitation(token!),
    enabled: !!token,
    retry: false,
    staleTime: 60_000,
  })
  const inv = preview.data

  const accept = async () => {
    if (!token || !inv) return
    setAccepting(true)
    setAcceptError(null)
    try {
      const s = await acceptInvitation(token)
      clearPendingInvite()
      setSession(s)
      toast({ tone: 'success', message: `You joined ${inv.workspaceName}.` })
      navigate('/dashboard', { replace: true })
    } catch (err) {
      setAccepting(false)
      if (isApiClientError(err, 'quota_exceeded'))
        setAcceptError(`${inv.workspaceName} has no free seats right now. Ask an admin to free one up or add seats, then try again.`)
      else if (isApiClientError(err, 'feature_locked'))
        setAcceptError(`${inv.workspaceName}’s plan doesn’t include teams at the moment. Ask the workspace owner to check their plan.`)
      else if (isApiClientError(err, 'token_expired') || isApiClientError(err, 'token_invalid')) void preview.refetch()
      else setAcceptError(authErrorMessage(err))
    }
  }

  const emailMatches = !!session && !!inv && session.user.email.toLowerCase() === inv.email.toLowerCase()

  // Back from "Create account" / "Sign in": accept straight away, the visitor already chose to join.
  useEffect(() => {
    if (autoTried.current || !emailMatches || inv?.status !== 'pending' || !readPendingInvite()?.continueAfterAuth) return
    autoTried.current = true
    void accept()
  })

  const continueTo = (path: '/signup' | '/login') => {
    if (!token || !inv) return
    savePendingInvite({ token, workspaceName: inv.workspaceName, email: inv.email, continueAfterAuth: true })
    navigate(`${path}?email=${encodeURIComponent(inv.email)}&next=${encodeURIComponent(INVITE_PATH)}`)
  }

  // ---- states ----

  if (!token)
    return (
      <AuthLayout
        icon={<Link2Off size={20} />}
        iconTone="warning"
        title="This invitation link is incomplete"
        lede="Open the link from your invitation email again. If it still doesn’t work, ask a workspace admin to invite you again."
        hideQuickSign
      >
        <HomeActions signedIn={!!session} />
      </AuthLayout>
    )

  if (preview.isPending || sessionLoading) return <InviteSkeleton />

  if (preview.isError) {
    const err = preview.error
    const unavailable = isApiClientError(err, 'not_found')
    return (
      <AuthLayout
        icon={<Link2Off size={20} />}
        iconTone="warning"
        title={unavailable ? 'Invitations aren’t available here' : 'This invitation link isn’t valid'}
        lede={
          isApiClientError(err, 'token_invalid')
            ? 'It may have been replaced by a newer invitation. Use the latest email, or ask a workspace admin to invite you again.'
            : unavailable
              ? 'This Quillsign server doesn’t offer team workspaces. Check the link with the person who invited you.'
              : authErrorMessage(err)
        }
        hideQuickSign
      >
        <HomeActions signedIn={!!session} />
      </AuthLayout>
    )
  }

  if (!inv) return <InviteSkeleton />

  if (inv.status !== 'pending') {
    const done = inv.status === 'accepted'
    return (
      <AuthLayout
        icon={done ? <CircleCheck size={20} /> : inv.status === 'expired' ? <TimerOff size={20} /> : <Ban size={20} />}
        iconTone={done ? 'success' : 'warning'}
        title={
          done ? 'This invitation was already accepted' : inv.status === 'expired' ? 'This invitation has expired' : 'This invitation was withdrawn'
        }
        lede={
          done
            ? `If that was you, sign in as ${inv.email} to open ${inv.workspaceName}.`
            : `Ask ${inv.invitedByName ?? 'a workspace admin'} to send you a new invitation to ${inv.workspaceName}.`
        }
        hideQuickSign
      >
        {done && emailMatches ? (
          <div className="qs-auth__stack">
            <LinkButton to="/dashboard" variant="primary" size="lg" block>
              Go to envelopes
            </LinkButton>
          </div>
        ) : (
          <HomeActions signedIn={!!session} />
        )}
      </AuthLayout>
    )
  }

  const role = ROLE[inv.role]
  const facts = (
    <dl className="qs-auth__facts">
      <div className="qs-auth__fact">
        <dt>Invited email</dt>
        <dd>{inv.email}</dd>
      </div>
      <div className="qs-auth__fact">
        <dt>Role</dt>
        <dd>
          {role.label}
          <span className="qs-auth__fact-sub">{role.does}</span>
        </dd>
      </div>
      <div className="qs-auth__fact">
        <dt>Expires</dt>
        <dd className="qs-tabular">{formatDate(inv.expiresAt)}</dd>
      </div>
    </dl>
  )
  const badge = (
    <div className="qs-auth__monogram" aria-hidden>
      {monogram(inv.workspaceName)}
    </div>
  )
  const lede = inv.invitedByName ? (
    <>
      <strong>{inv.invitedByName}</strong> invited you to work together on Quillsign.
    </>
  ) : (
    'You’ve been invited to work together on Quillsign.'
  )

  // Signed in with another account.
  if (session && !emailMatches)
    return (
      <AuthLayout
        badge={
          <div className="qs-auth__icon qs-auth__icon--warning" aria-hidden>
            <UserRoundX size={20} />
          </div>
        }
        title="This invitation is for a different account"
        lede={
          <>
            It was sent to <strong>{inv.email}</strong>, but you’re signed in as <strong>{session.user.email}</strong>. Sign out,
            then continue as {inv.email}.
          </>
        }
        hideQuickSign
      >
        <div className="qs-auth__stack">
          <Button
            variant="primary"
            size="lg"
            block
            onClick={async () => {
              savePendingInvite({ token, workspaceName: inv.workspaceName, email: inv.email })
              await signOut()
            }}
          >
            Sign out and continue
          </Button>
          <LinkButton to="/dashboard" variant="secondary" size="lg" block>
            Stay signed in as {session.user.name || session.user.email}
          </LinkButton>
        </div>
      </AuthLayout>
    )

  // Signed in with the invited email.
  if (session)
    return (
      <AuthLayout badge={badge} title={`Join ${inv.workspaceName}`} lede={lede} hideQuickSign>
        {facts}
        <div className="qs-auth__stack">
          {acceptError && <Notice tone="error">{acceptError}</Notice>}
          <Button variant="primary" size="lg" block loading={accepting} onClick={() => void accept()}>
            Join {inv.workspaceName}
          </Button>
          <LinkButton to="/dashboard" variant="subtle" size="lg" block>
            Not now
          </LinkButton>
        </div>
      </AuthLayout>
    )

  // Signed out.
  return (
    <AuthLayout
      badge={badge}
      title={`Join ${inv.workspaceName}`}
      lede={lede}
      footer={
        inv.accountExists ? (
          <>
            Not your email? Ask {inv.invitedByName ?? 'the admin'} to invite the right address.
          </>
        ) : (
          <>
            Already have an account with this email?{' '}
            <button type="button" className="qs-btn qs-btn--link" onClick={() => continueTo('/login')}>
              Sign in
            </button>
          </>
        )
      }
      hideQuickSign
    >
      {facts}
      <div className="qs-auth__stack">
        {inv.accountExists ? (
          <Button variant="primary" size="lg" block onClick={() => continueTo('/login')}>
            Sign in to accept
          </Button>
        ) : (
          <Button variant="primary" size="lg" block onClick={() => continueTo('/signup')}>
            Create account and join
          </Button>
        )}
      </div>
    </AuthLayout>
  )
}

function HomeActions({ signedIn }: { signedIn: boolean }) {
  return (
    <div className="qs-auth__stack">
      <LinkButton to={signedIn ? '/dashboard' : '/login'} variant="secondary" size="lg" block>
        {signedIn ? 'Go to envelopes' : 'Sign in'}
      </LinkButton>
    </div>
  )
}

function InviteSkeleton() {
  return (
    <AuthLayout
      badge={<Skeleton width={48} height={48} radius={10} className="qs-auth__skeleton-badge" />}
      title={<Skeleton variant="title" width="70%" height={28} />}
      hideQuickSign
    >
      <div className="qs-auth__stack" aria-busy="true" aria-label="Loading invitation">
        <Skeleton width="90%" height={14} />
        <Skeleton height={120} />
        <Skeleton height={44} />
      </div>
    </AuthLayout>
  )
}
