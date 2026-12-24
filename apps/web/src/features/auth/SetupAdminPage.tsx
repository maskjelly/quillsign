import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ServerCog, ShieldCheck } from 'lucide-react'
import { getHealth, isApiClientError } from '../../lib/api'
import { sessionKey, useSession } from '../../lib/session'
import { Button, LinkButton, Notice, Spinner, TextField } from '../../ui'
import { claimInstanceAdmin } from './authApi'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage } from './authUtils'
import { SETUP_TOKEN_INVALID, useRefreshAdminSetup } from './useAdminSetup'

// /setup: a signed-in user becomes the first administrator of a self-hosted server (task #120).

export default function SetupAdminPage() {
  const { session, isLoading } = useSession()
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth, staleTime: Infinity, retry: false })
  const [done, setDone] = useState(false)

  if (isLoading || health.isPending)
    return (
      <AuthLayout title="Set up this server" hideQuickSign>
        <p className="qs-auth__status" role="status">
          <Spinner /> One moment…
        </p>
      </AuthLayout>
    )

  if (done)
    return (
      <AuthLayout
        icon={<ShieldCheck size={20} />}
        iconTone="success"
        title="You’re the administrator"
        lede="This server now has its first administrator. The setup token can’t be used again."
        hideQuickSign
      >
        <div className="qs-auth__stack">
          <LinkButton to="/settings/billing" variant="primary" size="lg" block>
            Review server licence
          </LinkButton>
          <LinkButton to="/dashboard" variant="subtle" size="lg" block>
            Go to envelopes
          </LinkButton>
        </div>
      </AuthLayout>
    )

  const data = health.data
  const unavailable = !data || data.mode !== 'selfhost'
  if (unavailable || !data.adminSetupRequired || session?.user.isInstanceAdmin)
    return (
      <AuthLayout
        icon={<ServerCog size={20} />}
        title={
          session?.user.isInstanceAdmin ? 'You’re already the administrator' : unavailable ? 'Nothing to set up here' : 'This server is already set up'
        }
        lede={
          session?.user.isInstanceAdmin
            ? 'Your account administers this server.'
            : unavailable
              ? 'Server administrators only exist on self-hosted Quillsign.'
              : 'It already has an administrator. Ask them if you need administrator access.'
        }
        hideQuickSign
      >
        <div className="qs-auth__stack">
          <LinkButton to={session ? '/dashboard' : '/login'} variant="secondary" size="lg" block>
            {session ? 'Go to envelopes' : 'Sign in'}
          </LinkButton>
        </div>
      </AuthLayout>
    )

  if (!session)
    return (
      <AuthLayout
        icon={<ServerCog size={20} />}
        iconTone="accent"
        title="Set up this server"
        lede="This Quillsign server has no administrator yet. Create the first account with the setup token from the server log, or sign in and claim it."
        hideQuickSign
      >
        <div className="qs-auth__stack">
          <LinkButton to="/signup?setup=1" variant="primary" size="lg" block>
            Create administrator account
          </LinkButton>
          <LinkButton to="/login?next=%2Fsetup" variant="secondary" size="lg" block>
            Sign in to claim
          </LinkButton>
        </div>
      </AuthLayout>
    )

  return <ClaimForm onDone={() => setDone(true)} />
}

function ClaimForm({ onDone }: { onDone: () => void }) {
  const client = useQueryClient()
  const refreshAdminSetup = useRefreshAdminSetup()
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    if (!token.trim()) {
      setError('Paste the setup token.')
      return
    }
    setBusy(true)
    try {
      await claimInstanceAdmin(token.trim())
      await Promise.all([client.invalidateQueries({ queryKey: sessionKey }), refreshAdminSetup()])
      onDone()
    } catch (err) {
      if (isApiClientError(err, 'forbidden') || isApiClientError(err, 'validation_failed')) setError(err.message || SETUP_TOKEN_INVALID)
      else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      icon={<ServerCog size={20} />}
      iconTone="accent"
      title="Become this server’s administrator"
      lede="Paste the one-time setup token from the server log, or the value of ADMIN_BOOTSTRAP_TOKEN. Only the first person to use it becomes administrator."
      hideQuickSign
    >
      <form className="qs-auth__form" onSubmit={submit} noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          label="Setup token"
          className="qs-auth__mono"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={token}
          onChange={(e) => {
            setToken(e.target.value)
            if (error) setError(undefined)
          }}
          error={error}
          hint={error ? undefined : 'Search the log for “setupToken”. It changes every time the server restarts until it’s used.'}
          maxLength={256}
        />
        <Button type="submit" variant="primary" size="lg" block loading={busy}>
          Claim administrator role
        </Button>
      </form>
    </AuthLayout>
  )
}
