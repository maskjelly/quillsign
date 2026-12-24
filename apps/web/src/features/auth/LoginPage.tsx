import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { isApiClientError, login } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Notice, TextField } from '../../ui'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage, fieldErrors, isEmail, safeNext } from './authUtils'

export default function LoginPage() {
  const { session, setSession } = useSession()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [email, setEmail] = useState(params.get('email') ?? '')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (session) return <Navigate to={next} replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const local: Record<string, string> = {}
    if (!isEmail(email)) local.email = 'Enter the email you signed up with.'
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
      if (isApiClientError(err, 'unauthenticated') || isApiClientError(err, 'not_found'))
        setFormError('That email and password don’t match. Check them and try again.')
      else if (isApiClientError(err, 'validation_failed')) setErrors(fieldErrors(err))
      else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const signupHref = `/signup${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`

  return (
    <AuthLayout
      title="Welcome back"
      footer={
        <>
          New to Quillsign? <Link to={signupHref}>Create an account</Link>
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
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <TextField
          label="Password"
          type="password"
          revealable
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          labelAside={
            <Link to={`/reset${email ? `?email=${encodeURIComponent(email.trim())}` : ''}`} className="qs-auth__aside-link">
              Forgot password?
            </Link>
          }
        />
        <Button type="submit" variant="primary" size="lg" block loading={busy}>
          Sign in
        </Button>
      </form>
    </AuthLayout>
  )
}
