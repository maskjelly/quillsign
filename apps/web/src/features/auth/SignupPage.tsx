import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { isApiClientError, signup } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Checkbox, Notice, TextField } from '../../ui'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage, fieldErrors, isEmail, PASSWORD_MIN, safeNext } from './authUtils'

export default function SignupPage() {
  const { session, setSession } = useSession()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [name, setName] = useState('')
  const [email, setEmail] = useState(params.get('email') ?? '')
  const [password, setPassword] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (session) return <Navigate to={next} replace />

  const carryingDocument = next.startsWith('/envelopes/new')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const local: Record<string, string> = {}
    if (!name.trim()) local.name = 'Enter your name.'
    if (!isEmail(email)) local.email = 'Enter a valid email address.'
    if (password.length < PASSWORD_MIN) local.password = `Use at least ${PASSWORD_MIN} characters.`
    else if (password.trim().toLowerCase() === email.trim().toLowerCase()) local.password = 'Don’t use your email as your password.'
    if (!agreed) local.terms = 'Please accept the terms to create an account.'
    setErrors(local)
    setFormError(null)
    if (Object.keys(local).length) return
    setBusy(true)
    try {
      const s = await signup({ name: name.trim(), email: email.trim(), password })
      setSession(s)
      navigate(next, { replace: true })
    } catch (err) {
      if (isApiClientError(err, 'email_taken'))
        setErrors({ email: 'An account with this email already exists. Sign in instead, or reset your password.' })
      else if (isApiClientError(err, 'validation_failed')) setErrors(fieldErrors(err))
      else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const loginHref = `/login${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`

  return (
    <AuthLayout
      title="Create your account"
      lede={
        carryingDocument
          ? 'Your PDF stays in this tab. After you sign up you can upload it and send it for signature.'
          : 'Send PDFs to one or more people, track who has signed, and keep a full audit trail.'
      }
      footer={
        <>
          Already have an account? <Link to={loginHref}>Sign in</Link>
        </>
      }
    >
      <form className="qs-auth__form" onSubmit={submit} noValidate>
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField label="Name" autoComplete="name" autoFocus value={name} onChange={(e) => setName(e.target.value)} error={errors.name} maxLength={120} />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <TextField
          label="Password"
          type="password"
          revealable
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          hint={errors.password ? undefined : `At least ${PASSWORD_MIN} characters.`}
          maxLength={256}
        />
        <div className="qs-auth__terms">
          <Checkbox
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            label="I agree to the Quillsign terms of service and privacy policy."
            aria-invalid={!!errors.terms || undefined}
            aria-describedby={errors.terms ? 'terms-error' : undefined}
          />
          {errors.terms && (
            <p id="terms-error" className="qs-field__error">
              {errors.terms}
            </p>
          )}
        </div>
        <Button type="submit" variant="primary" size="lg" block loading={busy}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  )
}
