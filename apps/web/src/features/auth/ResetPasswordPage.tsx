import { useState, type FormEvent } from 'react'
import { Building2, KeyRound, Link2Off, MailCheck } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { confirmPasswordReset, isApiClientError, requestPasswordReset } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, LinkButton, Notice, TextField, useToast } from '../../ui'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage, fieldErrors, isEmail, PASSWORD_MIN } from './authUtils'
import { ssoRequiredPath, startSso } from './sso'

/** /reset asks for an email; /reset?token=… (link from the email) sets a new password. */
export default function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token')
  return token ? <ChooseNewPassword token={token} /> : <RequestReset initialEmail={params.get('email') ?? ''} />
}

function RequestReset({ initialEmail }: { initialEmail: string }) {
  const [email, setEmail] = useState(initialEmail)
  const [error, setError] = useState<string | undefined>()
  const [formError, setFormError] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [ssoPath, setSsoPath] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    if (!isEmail(email)) {
      setError('Enter the email you signed up with.')
      return
    }
    setError(undefined)
    setBusy(true)
    try {
      await requestPasswordReset({ email: email.trim() })
      setSentTo(email.trim())
    } catch (err) {
      const sso = ssoRequiredPath(err)
      if (sso) setSsoPath(sso)
      else if (isApiClientError(err, 'validation_failed')) setError(fieldErrors(err).email ?? 'Enter a valid email address.')
      else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (ssoPath)
    return (
      <AuthLayout
        icon={<Building2 size={20} />}
        iconTone="accent"
        title="Your organization uses single sign-on"
        lede="This email signs in through your company’s identity provider, so there’s no Quillsign password to reset."
        footer={
          <>
            Different account? <button type="button" className="qs-btn qs-btn--link" onClick={() => setSsoPath(null)}>Use another email</button>
          </>
        }
      >
        <div className="qs-auth__stack">
          <Button variant="primary" size="lg" block onClick={() => startSso(ssoPath, '/dashboard')}>
            Continue with single sign-on
          </Button>
        </div>
      </AuthLayout>
    )

  if (sentTo)
    return (
      <AuthLayout
        icon={<MailCheck size={20} />}
        iconTone="accent"
        title="Check your email"
        lede={
          <>
            If an account exists for <strong>{sentTo}</strong>, we sent a link to choose a new password. It works once and
            expires soon.
          </>
        }
        footer={
          <>
            Remembered it? <Link to="/login">Sign in</Link>
          </>
        }
      >
        <div className="qs-auth__stack">
          <p className="qs-auth__muted">
            Nothing arrived? Check your spam folder, or{' '}
            <button type="button" className="qs-btn qs-btn--link" onClick={() => setSentTo(null)}>
              try a different email
            </button>
            .
          </p>
        </div>
      </AuthLayout>
    )

  return (
    <AuthLayout
      title="Reset your password"
      lede="Enter the email you use for Quillsign and we’ll send you a link to choose a new password."
      footer={
        <>
          Remembered it? <Link to="/login">Sign in</Link>
        </>
      }
    >
      <form className="qs-auth__form" onSubmit={submit} noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoFocus
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            if (error && isEmail(e.target.value)) setError(undefined)
          }}
          onBlur={() => email.trim() && setError(isEmail(email) ? undefined : 'Enter a valid email address.')}
          error={error}
        />
        <Button type="submit" variant="primary" size="lg" block loading={busy}>
          Send reset link
        </Button>
      </form>
    </AuthLayout>
  )
}

function ChooseNewPassword({ token }: { token: string }) {
  const { setSession } = useSession()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [linkDead, setLinkDead] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const local: Record<string, string> = {}
    if (password.length < PASSWORD_MIN) local.password = `Use at least ${PASSWORD_MIN} characters.`
    if (confirm !== password) local.confirm = 'The two passwords don’t match.'
    setErrors(local)
    setFormError(null)
    if (Object.keys(local).length) return
    setBusy(true)
    try {
      const s = await confirmPasswordReset({ token, password })
      setSession(s)
      toast({ message: 'Password updated. You’re signed in.', tone: 'success' })
      navigate('/dashboard', { replace: true })
    } catch (err) {
      const sso = ssoRequiredPath(err)
      if (sso) return startSso(sso, '/dashboard')
      if (isApiClientError(err, 'token_invalid') || isApiClientError(err, 'token_expired') || isApiClientError(err, 'not_found'))
        setLinkDead(true)
      else if (isApiClientError(err, 'validation_failed')) {
        const f = fieldErrors(err)
        if (f.token) setLinkDead(true)
        else setErrors(f)
      } else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (linkDead)
    return (
      <AuthLayout
        icon={<Link2Off size={20} />}
        iconTone="warning"
        title="This link has expired"
        lede="Reset links work once and only for a short time. Ask for a new one and use the latest email."
        hideQuickSign
      >
        <div className="qs-auth__stack">
          <LinkButton to="/reset" variant="primary" size="lg" block>
            Send a new link
          </LinkButton>
        </div>
      </AuthLayout>
    )

  return (
    <AuthLayout icon={<KeyRound size={20} />} title="Choose a new password" lede="You’ll be signed in on this device. Other devices stay signed in until their session ends.">
      <form className="qs-auth__form" onSubmit={submit} noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          label="New password"
          type="password"
          revealable
          autoComplete="new-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          hint={errors.password ? undefined : `At least ${PASSWORD_MIN} characters.`}
          maxLength={256}
        />
        <TextField
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
          maxLength={256}
        />
        <Button type="submit" variant="primary" size="lg" block loading={busy}>
          Save password and sign in
        </Button>
      </form>
    </AuthLayout>
  )
}
