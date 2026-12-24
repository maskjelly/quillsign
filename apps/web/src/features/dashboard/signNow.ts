import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { getSignLink, isApiClientError } from '../../lib/api'
import { useSession } from '../../lib/session'

/**
 * "Sign now" from the dashboard or envelope detail (#156). POST /api/envelopes/:id/sign-link answers 403
 * forbidden when the account can't sign from the app (unverified email, viewer role, API key without
 * embedded signing; security #80) and not_your_turn when someone earlier in the order hasn't signed.
 * Each reason gets its own explanation and, where the user can fix it, an action.
 */
export type SignNowProblem =
  | { kind: 'unverified'; envelopeId: string }
  | { kind: 'viewer'; envelopeId: string }
  | { kind: 'forbidden'; envelopeId: string; message: string }
  | { kind: 'not_your_turn'; envelopeId: string }
  | { kind: 'failed'; envelopeId: string }

export function signNowProblem(err: unknown, envelopeId: string, emailVerified: boolean | undefined): SignNowProblem {
  if (isApiClientError(err, 'not_your_turn')) return { kind: 'not_your_turn', envelopeId }
  if (isApiClientError(err, 'forbidden')) {
    // The 403 shares one code, so the server's sentence says which rule applied; the session's
    // emailVerified is the fallback when the wording changes. Anything else shows the server's sentence.
    if (/confirm your email/i.test(err.message)) return { kind: 'unverified', envelopeId }
    if (/viewer/i.test(err.message)) return { kind: 'viewer', envelopeId }
    if (emailVerified === false) return { kind: 'unverified', envelopeId }
    return { kind: 'forbidden', envelopeId, message: err.message }
  }
  return { kind: 'failed', envelopeId }
}

/** Opens the signing page for the current user, or explains why it can't. */
export function useSignNow() {
  const { session } = useSession()
  const client = useQueryClient()
  const [signingId, setSigningId] = useState<string | null>(null)
  const [problem, setProblem] = useState<SignNowProblem | null>(null)

  const signNow = async (envelopeId: string) => {
    setSigningId(envelopeId)
    setProblem(null)
    try {
      const { url } = await getSignLink(envelopeId)
      window.location.assign(url)
    } catch (err) {
      setSigningId(null)
      const p = signNowProblem(err, envelopeId, session?.user.emailVerified)
      setProblem(p)
      // The turn may have moved on since the list loaded.
      if (p.kind === 'not_your_turn') void client.invalidateQueries({ queryKey: ['envelopes'] })
    }
  }

  return { signNow, signingId, problem, dismiss: () => setProblem(null) }
}
