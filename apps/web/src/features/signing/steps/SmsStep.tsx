import type { SignerView, SmsVerificationView } from '@quillsign/core'
import { CircleAlert, MessageSquareText } from 'lucide-react'
import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from 'react'
import { isApiClientError } from '../../../lib/api'
import { Button, Notice } from '../../../ui'
import { CodeInput } from '../components/CodeInput'
import type { SignerApi } from '../signerApi'
import { IntroCard } from './IntroCard'

interface Props {
  view: SignerView
  verification: SmsVerificationView
  api: Pick<SignerApi, 'smsSend' | 'smsVerify'>
  /** The signer passed: the server returns the unlocked SignerView. */
  onVerified: (next: SignerView) => void
  /** Too many wrong codes (423 verification_locked or verification.locked). */
  onLocked: () => void
  /** The SMS verifier is not loaded on the server (503 verification_unavailable). */
  onUnavailable: () => void
}

const CODE_LENGTH = 6

// One shared 1 s clock (useSyncExternalStore keeps render pure and never shows a stale time after a re-send).
const subscribeSecond = (onTick: () => void) => {
  const id = window.setInterval(onTick, 1000)
  return () => window.clearInterval(id)
}
const nowSecond = () => Math.floor(Date.now() / 1000)

/** Seconds until an ISO time (0 when past or null), updated every second. */
function useSecondsUntil(iso: string | null): number {
  const now = useSyncExternalStore(subscribeSecond, nowSecond)
  const target = iso ? Date.parse(iso) / 1000 : 0
  return Math.max(0, Math.ceil(target - now))
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
/** Calm expiry wording: whole minutes, seconds only in the last minute. */
const expiryText = (s: number) => (s > 60 ? `${Math.ceil(s / 60)} minutes` : mmss(s))

/**
 * Text-message code step (task #128, decision commercial:sms-verification): after the access code, before consent.
 * Send a code to the masked number, enter 6 digits, resend after a cooldown; clear states for expiry, limits and
 * lockout. No upsell: this is the sender's paid feature, the signer just sees a security step.
 */
export function SmsStep({ view, verification, api, onVerified, onLocked, onUnavailable }: Props) {
  const [v, setV] = useState(verification)
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryAt, setRetryAt] = useState<string | null>(null)
  const errorId = useId()
  const resendIn = useSecondsUntil(retryAt ?? v.resendAvailableAt)
  const expiresIn = useSecondsUntil(v.codeExpiresAt)
  const expired = v.codeSent && !!v.codeExpiresAt && expiresIn === 0
  const entering = v.codeSent && !expired

  const send = async () => {
    setSending(true)
    setError(null)
    try {
      const res = await api.smsSend()
      setV(res.verification)
      setRetryAt(null)
      setCode('')
    } catch (err) {
      if (isApiClientError(err, 'verification_locked')) return onLocked()
      if (isApiClientError(err, 'verification_unavailable')) return onUnavailable()
      if (isApiClientError(err, 'rate_limited')) {
        const secs = (err.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds
        if (secs) setRetryAt(new Date(Date.now() + secs * 1000).toISOString())
      }
      setError(err instanceof Error ? err.message : "We couldn't send the code. Try again.")
    } finally {
      setSending(false)
    }
  }

  const verify = async (value: string) => {
    if (verifying) return
    if (value.length !== CODE_LENGTH) return setError('Enter all 6 digits of the code.')
    setVerifying(true)
    setError(null)
    try {
      onVerified(await api.smsVerify({ code: value }))
    } catch (err) {
      setCode('')
      if (isApiClientError(err, 'verification_locked')) return onLocked()
      if (isApiClientError(err, 'verification_unavailable')) return onUnavailable()
      if (isApiClientError(err, 'verification_required')) {
        const d = err.details as { attemptsLeft?: number; codeBurned?: boolean } | undefined
        if (d?.codeBurned) {
          setV((cur) => ({ ...cur, codeSent: false, codeExpiresAt: null, attemptsLeft: d.attemptsLeft ?? cur.attemptsLeft }))
          setError("That code isn't right. Send a new code to try again.")
        } else {
          const left = d?.attemptsLeft
          setError(
            left !== undefined && left <= 3
              ? `That code isn't right. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`
              : "That code isn't right. Check the text message and try again.",
          )
        }
      } else if (isApiClientError(err, 'invalid_state') && (err.details as { reason?: string } | undefined)?.reason === 'code_expired') {
        setV((cur) => ({ ...cur, codeSent: false, codeExpiresAt: null }))
        setError('That code has expired. Send a new one.')
      } else setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setVerifying(false)
    }
  }

  // Android Chrome: read the code straight from the SMS (WebOTP, the message ends with "@host #code").
  useEffect(() => {
    if (!entering || !('OTPCredential' in window)) return
    const ac = new AbortController()
    const credentials = navigator.credentials as unknown as { get(o: object): Promise<{ code?: string } | null> }
    credentials
      .get({ otp: { transport: ['sms'] }, signal: ac.signal })
      .then((otp) => {
        if (otp?.code) {
          setCode(otp.code)
          void verify(otp.code)
        }
      })
      .catch(() => {})
    return () => ac.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entering])

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void verify(code)
  }

  const phone = <span className="qs-sg-phone">{v.phoneMasked}</span>
  const outOfCodes = v.sendsLeft <= 0

  return (
    <div className="qs-sg-card">
      <IntroCard view={view} />
      <section className="qs-sg-step qs-sg-sms" aria-labelledby={`${errorId}-title`}>
        <div className="qs-sg-step-head">
          <span className="qs-sg-step-icon" aria-hidden>
            <MessageSquareText size={18} />
          </span>
          <div>
            <h2 id={`${errorId}-title`} className="qs-sg-heading">
              {entering ? 'Enter the 6-digit code' : 'Verify your phone number'}
            </h2>
            <p className="qs-sg-step-lede">
              {entering ? <>We texted a code to {phone}. It expires in {expiryText(expiresIn)}.</> : <>{view.sender.name} asked us to confirm it's you. We'll text a 6-digit code to {phone}.</>}
            </p>
          </div>
        </div>

        {entering ? (
          <form className="qs-sg-sms-form" onSubmit={onSubmit} noValidate>
            <CodeInput
              label="6-digit code"
              value={code}
              onChange={(c) => {
                setCode(c)
                if (error) setError(null)
              }}
              onComplete={(c) => void verify(c)}
              invalid={!!error}
              disabled={verifying}
              describedBy={error ? errorId : undefined}
              autoFocus
            />
            {error && <FieldError id={errorId}>{error}</FieldError>}
            <Button type="submit" variant="primary" size="lg" block loading={verifying} disabled={code.length !== CODE_LENGTH && !verifying}>
              Verify
            </Button>
            <p className="qs-sg-sms-resend" aria-live="polite">
              Didn't get it?{' '}
              {outOfCodes ? (
                <span>No more codes today. Contact {view.sender.name}.</span>
              ) : resendIn > 0 ? (
                <span className="qs-sg-tabular">Resend in {mmss(resendIn)}</span>
              ) : (
                <button type="button" className="qs-sg-textlink" onClick={() => void send()} disabled={sending}>
                  {sending ? 'Sending…' : 'Resend code'}
                </button>
              )}
              {!outOfCodes && v.sendsLeft <= 2 && (
                <span className="qs-sg-sms-left">
                  {' '}
                  · {v.sendsLeft} {v.sendsLeft === 1 ? 'code' : 'codes'} left today
                </span>
              )}
            </p>
          </form>
        ) : (
          <div className="qs-sg-sms-form">
            {expired && !error && <FieldError id={errorId}>That code has expired. Send a new one.</FieldError>}
            {error && (error.length > 80 ? <Notice tone="error">{error}</Notice> : <FieldError id={errorId}>{error}</FieldError>)}
            <Button
              variant="primary"
              size="lg"
              block
              loading={sending}
              disabled={outOfCodes || resendIn > 0}
              onClick={() => void send()}
            >
              {resendIn > 0 ? <span className="qs-sg-tabular">Send a new code in {mmss(resendIn)}</span> : expired || error ? 'Send a new code' : 'Text me a code'}
            </Button>
            {outOfCodes ? (
              <p className="qs-sg-sms-resend">No more codes can be sent today. Contact {view.sender.name}.</p>
            ) : (
              <p className="qs-sg-sms-resend">Message and data rates may apply.</p>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p className="qs-sg-field-error" id={id} role="alert">
      <CircleAlert size={14} aria-hidden />
      {children}
    </p>
  )
}
