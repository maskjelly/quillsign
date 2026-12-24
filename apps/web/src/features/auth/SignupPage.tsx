import { useState, type FormEvent } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { useIsCloud } from '../../app/deployment'
import { isApiClientError } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Checkbox, Notice, TextField, useToast } from '../../ui'
import { signupWithSetup } from './authApi'
import { AuthLayout } from './AuthLayout'
import { authErrorMessage, fieldErrors, isEmail, PASSWORD_MIN, safeNext } from './authUtils'
import { inviteContext } from './inviteStore'
import { ssoRequiredPath, startSso } from './sso'
import { SETUP_TOKEN_INVALID, useAdminSetupRequired, useRefreshAdminSetup } from './useAdminSetup'

type Field = 'name' | 'email' | 'password'

export default function SignupPage() {
  const { session, setSession } = useSession()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const invite = inviteContext(next)
  const [name, setName] = useState('')
  const [email, setEmail] = useState(params.get('email') ?? invite?.email ?? '')
  const [password, setPassword] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [setupToken, setSetupToken] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [redirecting, setRedirecting] = useState(false)
  // Links only in cloud mode: on a self-hosted instance these documents are not the operator's terms.
  const cloud = useIsCloud()
  const adminSetup = useAdminSetupRequired()
  const openSetup = params.get('setup') === '1'
  const refreshAdminSetup = useRefreshAdminSetup()

  if (session && !redirecting) return <Navigate to={next} replace />

  const carryingDocument = next.startsWith('/envelopes/new')

  const check = (field: Field, v: { name?: string; email?: string; password?: string } = {}): string | undefined => {
    const n = v.name ?? name
    const em = v.email ?? email
    const pw = v.password ?? password
    if (field === 'name') return n.trim() ? undefined : 'Enter your name.'
    if (field === 'email') return isEmail(em) ? undefined : 'Enter a valid email address.'
    if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`
    if (pw.trim().toLowerCase() === em.trim().toLowerCase()) return 'Don’t use your email as your password.'
    return undefined
  }
  const setFieldError = (key: string, message: string | undefined) =>
    setErrors((e) => {
      const { [key]: _drop, ...rest } = e
      return message ? { ...rest, [key]: message } : rest
    })
  /** Inline validation: on blur once something was typed, then live while the field shows an error. */
  const blur = (field: Field, value: string) => () => value.trim() && setFieldError(field, check(field))
  const live = (field: Field, value: string) => errors[field] && setFieldError(field, check(field, { [field]: value }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const local: Record<string, string> = {}
    for (const f of ['name', 'email', 'password'] as const) {
      const msg = check(f)
      if (msg) local[f] = msg
    }
    if (!agreed) local.terms = 'Please accept the terms to create an account.'
    setErrors(local)
    setFormError(null)
    if (Object.keys(local).length) return
    setBusy(true)
    const token = adminSetup ? setupToken.trim() : ''
    try {
      const s = await signupWithSetup({ name: name.trim(), email: email.trim(), password, ...(token ? { adminBootstrapToken: token } : {}) })
      setSession(s)
      if (token) {
        void refreshAdminSetup()
        toast({ tone: 'success', message: 'Account created. You’re the administrator of this server.' })
      }
      navigate(next, { replace: true })
    } catch (err) {
      const ssoPath = ssoRequiredPath(err)
      if (ssoPath) {
        setRedirecting(true)
        startSso(ssoPath, next)
        return
      }
      if (isApiClientError(err, 'email_taken'))
        setErrors({ email: 'An account with this email already exists. Sign in instead, or reset your password.' })
      else if (isApiClientError(err, 'validation_failed')) {
        const f = fieldErrors(err)
        if (f.adminBootstrapToken) f.setupToken = f.adminBootstrapToken
        setErrors(f)
      } else if (token && isApiClientError(err, 'forbidden')) setErrors({ setupToken: err.message || SETUP_TOKEN_INVALID })
      else setFormError(authErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const loginHref = `/login${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`

  if (redirecting)
    return (
      <AuthLayout
        title="Your organization uses single sign-on"
        lede="Accounts for this email are created through your company’s sign-in. Taking you there now…"
        hideQuickSign
      />
    )

  return (
    <AuthLayout
      title={invite?.workspaceName ? `Create an account to join ${invite.workspaceName}` : 'Create your Quillsign account'}
      lede={
        invite?.workspaceName
          ? 'Use the email address your invitation was sent to.'
          : carryingDocument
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
        <TextField
          label="Full name"
          autoComplete="name"
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            live('name', e.target.value)
          }}
          onBlur={blur('name', name)}
          error={errors.name}
          maxLength={120}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            live('email', e.target.value)
          }}
          onBlur={blur('email', email)}
          error={errors.email}
        />
        <TextField
          label="Password"
          type="password"
          revealable
          autoComplete="new-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            live('password', e.target.value)
          }}
          onBlur={blur('password', password)}
          error={errors.password}
          hint={errors.password ? undefined : `At least ${PASSWORD_MIN} characters.`}
          maxLength={256}
        />
        {adminSetup && (
          <details className="qs-auth__disclosure" open={openSetup || !!setupToken || !!errors.setupToken || undefined}>
            <summary>
              <ChevronRight size={14} aria-hidden />
              Setting up this server?
            </summary>
            <div className="qs-auth__disclosure-body">
              <p className="qs-auth__muted">
                This server has no administrator yet. Paste the setup token from the server log or{' '}
                <code>ADMIN_BOOTSTRAP_TOKEN</code> to become its administrator.
              </p>
              <TextField
                label={
                  <>
                    Setup token <span className="qs-auth__optional">(optional)</span>
                  </>
                }
                className="qs-auth__mono"
                autoComplete="off"
                spellCheck={false}
                value={setupToken}
                onChange={(e) => {
                  setSetupToken(e.target.value)
                  if (errors.setupToken) setFieldError('setupToken', undefined)
                }}
                error={errors.setupToken}
                maxLength={256}
              />
            </div>
          </details>
        )}
        <div className="qs-auth__terms">
          <Checkbox
            checked={agreed}
            onChange={(e) => {
              setAgreed(e.target.checked)
              if (e.target.checked) setFieldError('terms', undefined)
            }}
            label={
              cloud ? (
                <>
                  I agree to the Quillsign{' '}
                  <Link to="/terms" target="_blank" rel="noopener">
                    terms of service
                  </Link>{' '}
                  and{' '}
                  <Link to="/privacy" target="_blank" rel="noopener">
                    privacy policy
                  </Link>
                  .
                </>
              ) : (
                'I agree to the Quillsign terms of service and privacy policy.'
              )
            }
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
