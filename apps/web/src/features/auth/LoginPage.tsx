import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, Building2 } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { isApiClientError, login } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Notice, Spinner, TextField } from '../../ui'
import { discoverSso } from './authApi'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage, fieldErrors, isEmail, safeNext } from './authUtils'
import { inviteContext } from './inviteStore'
import { emailDomain, ssoErrorMessage, ssoRequiredPath, startSso } from './sso'

const EMAIL_ERROR = 'Enter the email you signed up with.'

export default function LoginPage() {
  const { session, setSession } = useSession()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const next = safeNext(params.get('next'))
  const invite = inviteContext(next)
  const [mode, setMode] = useState<'password' | 'sso'>(params.get('sso') === '1' ? 'sso' : 'password')
  const [email, setEmail] = useState(params.get('email') ?? invite?.email ?? '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [redirectingTo, setRedirectingTo] = useState<string | null>(null)
  // ?sso_error=<code> from the SSO callback: read once, then drop it from the address bar.
  const [ssoError] = useState(() => params.get('sso_error'))
  useEffect(() => {
    if (!params.has('sso_error')) return
    setParams(
      (p) => {
        p.delete('sso_error')
        return p
      },
      { replace: true },
    )
  }, [params, setParams])

  if (session) return <Navigate to={next} replace />

  const validateEmail = (v: string) => (isEmail(v) ? undefined : EMAIL_ERROR)
  const setFieldError = (key: string, message: string | undefined) =>
    setErrors((e) => {
      const { [key]: _drop, ...rest } = e
      return message ? { ...rest, [key]: message } : rest
    })

  const goSso = (startPath: string, name: string | null) => {
    setRedirectingTo(name ?? 'your organization')
    startSso(startPath, next)
  }

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault()
    const local: Record<string, string> = {}
    if (!isEmail(email)) local.email = EMAIL_ERROR
    if (!password) local.password = 'Enter your password.'
    setErrors(local)
    setFormError(null)
    if (Object.keys(local).length) return
    setBusy(true)
    try {
      const s = await login({ email: email.trim(), password })
      setSession(s)
      navigate(next, { replace: true })
    } catch (err) {
      const ssoPath = ssoRequiredPath(err)
      if (ssoPath) return goSso(ssoPath, null)
      if (isApiClientError(err, 'unauthenticated') || isApiClientError(err, 'not_found'))
        setFormError('That email and password don’t match. Check them and try again.')
      else if (isApiClientError(err, 'validation_failed')) setErrors(fieldErrors(err))
      else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const submitSso = async (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    const local = validateEmail(email)
    setErrors(local ? { email: local } : {})
    if (local) return
    setBusy(true)
    try {
      const found = await discoverSso(email.trim())
      if (found.sso && found.startPath) return goSso(found.startPath, found.displayName)
      setErrors({ email: `Single sign-on isn’t set up for ${emailDomain(email)}. Sign in with your password instead.` })
    } catch (err) {
      if (isApiClientError(err, 'not_found')) setFormError('Single sign-on isn’t available on this server. Sign in with your password.')
      else if (isApiClientError(err, 'validation_failed')) setErrors({ email: EMAIL_ERROR })
      else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const keepNext = params.get('next') ? `?next=${encodeURIComponent(next)}` : ''
  const signupHref = `/signup${keepNext}`
  const switchMode = (m: 'password' | 'sso') => {
    setMode(m)
    setErrors({})
    setFormError(null)
  }

  const ssoNotice = ssoError && (
    <Notice tone="error" title={ssoErrorMessage(ssoError).title}>
      {ssoErrorMessage(ssoError).body}
    </Notice>
  )

  const emailField = (autoFocus: boolean) => (
    <TextField
      label={mode === 'sso' ? 'Work email' : 'Email'}
      type="email"
      autoComplete="email"
      inputMode="email"
      autoFocus={autoFocus}
      value={email}
      onChange={(e) => {
        setEmail(e.target.value)
        if (errors.email) setFieldError('email', validateEmail(e.target.value))
      }}
      onBlur={() => email.trim() && setFieldError('email', validateEmail(email))}
      error={errors.email}
    />
  )

  if (redirectingTo)
    return (
      <AuthLayout title="Redirecting to single sign-on" lede={`Taking you to ${redirectingTo} to finish signing in.`} hideQuickSign>
        <p className="qs-auth__status" role="status">
          <Spinner /> One moment…
        </p>
      </AuthLayout>
    )

  if (mode === 'sso')
    return (
      <AuthLayout
        title="Sign in with SSO"
        lede="Enter your work email. We’ll send you to your organization’s sign-in page."
        footer={
          <>
            New to Quillsign? <Link to={signupHref}>Create an account</Link>
          </>
        }
      >
        <form className="qs-auth__form" onSubmit={submitSso} noValidate>
          {ssoNotice}
          {formError && <Notice tone="error">{formError}</Notice>}
          {emailField(true)}
          <Button type="submit" variant="primary" size="lg" block loading={busy}>
            Continue
          </Button>
          <Button variant="link" className="qs-auth__back" leadingIcon={<ArrowLeft size={16} aria-hidden />} onClick={() => switchMode('password')}>
            Sign in with password
          </Button>
        </form>
      </AuthLayout>
    )

  return (
    <AuthLayout
      title={invite?.workspaceName ? `Sign in to join ${invite.workspaceName}` : 'Sign in to Quillsign'}
      lede={invite?.workspaceName ? 'Use the account your invitation was sent to.' : 'Welcome back. Enter your details to continue.'}
      footer={
        <>
          New to Quillsign? <Link to={signupHref}>Create an account</Link>
        </>
      }
    >
      <form className="qs-auth__form" onSubmit={submitPassword} noValidate>
        {ssoNotice}
        {formError && <Notice tone="error">{formError}</Notice>}
        {emailField(!ssoError)}
        <TextField
          label="Password"
          type="password"
          revealable
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            if (errors.password && e.target.value) setFieldError('password', undefined)
          }}
          error={errors.password}
          labelAside={
            <Link
              to={`/reset${isEmail(email) ? `?email=${encodeURIComponent(email.trim())}` : ''}`}
              className="qs-auth__link qs-auth__link--small"
            >
              Forgot password?
            </Link>
          }
        />
        <Button type="submit" variant="primary" size="lg" block loading={busy}>
          Sign in
        </Button>
        <div className="qs-auth__divider">or</div>
        <Button variant="secondary" size="lg" block leadingIcon={<Building2 size={16} aria-hidden />} onClick={() => switchMode('sso')}>
          Sign in with SSO
        </Button>
      </form>
    </AuthLayout>
  )
}
