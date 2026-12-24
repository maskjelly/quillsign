import { useEffect, useRef, useState } from 'react'
import { CircleCheck, MailWarning } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { isApiClientError, resendVerifyEmail, verifyEmail } from '../../lib/api'
import { sessionKey, useSession } from '../../lib/session'
import { Button, LinkButton, Notice, Spinner } from '../../ui'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage } from './authUtils'

type State = { kind: 'checking' } | { kind: 'verified' } | { kind: 'failed'; message: string }

/** /verify-email?token=… from the verification email. */
export default function VerifyEmailPage() {
  const [params] = useSearchParams()
  const token = params.get('token')
  const { session } = useSession()
  const client = useQueryClient()
  const started = useRef(false)
  const [state, setState] = useState<State>(token ? { kind: 'checking' } : { kind: 'failed', message: 'This link is missing its code.' })

  useEffect(() => {
    if (!token || started.current) return
    started.current = true
    verifyEmail({ token })
      .then(() => {
        setState({ kind: 'verified' })
        void client.invalidateQueries({ queryKey: sessionKey })
      })
      .catch((err) =>
        setState({
          kind: 'failed',
          message:
            isApiClientError(err, 'token_invalid') || isApiClientError(err, 'token_expired') || isApiClientError(err, 'not_found') || isApiClientError(err, 'validation_failed')
              ? 'This link has expired or was already used.'
              : authErrorMessage(err),
        }),
      )
  }, [token, client])

  if (state.kind === 'checking')
    return (
      <AuthLayout title="Verifying your email" lede="Checking the link from your inbox." hideQuickSign>
        <p className="qs-auth__status" role="status">
          <Spinner /> One moment…
        </p>
      </AuthLayout>
    )

  if (state.kind === 'verified')
    return (
      <AuthLayout
        icon={<CircleCheck size={20} />}
        iconTone="success"
        title="Email verified"
        lede="Thanks for confirming. You can now send envelopes for signature."
        hideQuickSign
      >
        <div className="qs-auth__stack">
          <LinkButton to={session ? '/dashboard' : '/login'} variant="primary" size="lg" block>
            {session ? 'Go to envelopes' : 'Sign in'}
          </LinkButton>
        </div>
      </AuthLayout>
    )

  return (
    <AuthLayout
      icon={<MailWarning size={20} />}
      iconTone="warning"
      title="We couldn’t verify your email"
      lede={state.message}
      hideQuickSign
    >
      <div className="qs-auth__stack">
        {session ? <ResendButton /> : (
          <LinkButton to="/login?next=%2Fsettings%2Fprofile" variant="primary" size="lg" block>
            Sign in to get a new link
          </LinkButton>
        )}
      </div>
    </AuthLayout>
  )
}

function ResendButton() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const resend = async () => {
    setBusy(true)
    try {
      await resendVerifyEmail()
      setResult({ ok: true, message: 'We sent a new verification link. Use the latest email.' })
    } catch (err) {
      setResult({ ok: false, message: authErrorMessage(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {result && <Notice tone={result.ok ? 'success' : 'error'}>{result.message}</Notice>}
      <Button variant="primary" size="lg" block loading={busy} onClick={() => void resend()} disabled={result?.ok}>
        Send a new link
      </Button>
    </>
  )
}
