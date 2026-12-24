import { useState } from 'react'
import { CircleCheck } from 'lucide-react'
import { resendVerifyEmail } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Button, Notice } from '../../ui'
import type { SignNowProblem } from './signNow'

const COPY: Record<Exclude<SignNowProblem['kind'], 'forbidden'>, { title: string; body: string }> = {
  unverified: {
    title: 'Confirm your email address to sign here',
    body: 'For your security, signing from your dashboard needs a confirmed email address. You can also sign with the link in your invitation email.',
  },
  viewer: {
    title: 'Viewers can’t sign from the dashboard',
    body: 'Your role in this workspace is view-only. Use the link in your invitation email to sign, or ask an admin to change your role.',
  },
  not_your_turn: {
    title: 'It isn’t your turn to sign yet',
    body: 'Someone earlier in the signing order still needs to sign. We’ll email you when it’s your turn.',
  },
  failed: {
    title: 'We couldn’t open the signing page',
    body: 'Check your connection and try again. You can also sign with the link in your invitation email.',
  },
}

/** Persistent explanation for a failed Sign now (warning tone: nothing is broken, there's a next step). */
export function SignNowNotice({ problem, onDismiss, onRetry, className }: { problem: SignNowProblem; onDismiss: () => void; onRetry?: () => void; className?: string }) {
  const copy = problem.kind === 'forbidden' ? { title: 'You can’t sign this from the dashboard', body: problem.message } : COPY[problem.kind]
  return (
    <Notice
      tone={problem.kind === 'failed' ? 'error' : 'warning'}
      title={copy.title}
      onDismiss={onDismiss}
      className={className}
      action={
        problem.kind === 'unverified' ? <ResendVerification /> : problem.kind === 'failed' && onRetry ? <Button size="sm" onClick={onRetry}>Try again</Button> : undefined
      }
    >
      {copy.body}
    </Notice>
  )
}

function ResendVerification() {
  const { session } = useSession()
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle')
  const resend = async () => {
    setState('busy')
    try {
      await resendVerifyEmail()
      setState('sent')
    } catch {
      setState('error')
    }
  }
  if (state === 'sent')
    return (
      <span className="qs-signnow__sent" role="status">
        <CircleCheck size={14} aria-hidden />
        Sent to {session?.user.email ?? 'your inbox'}
      </span>
    )
  return (
    <Button size="sm" loading={state === 'busy'} onClick={() => void resend()}>
      {state === 'error' ? 'Try again' : 'Resend confirmation email'}
    </Button>
  )
}
