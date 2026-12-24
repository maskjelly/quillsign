import type { SignerView } from '@quillsign/core'
import { KeyRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { isApiClientError } from '../../../lib/api'
import { Button, TextField } from '../../../ui'
import { firstName } from '../model'
import { IntroCard } from './IntroCard'

interface Props {
  view: SignerView
  onSubmit: (code: string) => Promise<SignerView>
  onLocked: () => void
}

/** Access code gate (DESIGN.md §5.8.1). The code was shared by the sender outside of email. */
export function AccessCodeStep({ view, onSubmit, onLocked }: Props) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sender = firstName(view.sender.name)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!code.trim()) return setError('Enter the access code to continue.')
    setBusy(true)
    setError(null)
    try {
      await onSubmit(code.trim())
    } catch (err) {
      if (isApiClientError(err, 'access_code_locked')) return onLocked()
      if (isApiClientError(err, 'access_code_required')) {
        const left = (err.details as { attemptsLeft?: number } | undefined)?.attemptsLeft
        setError(
          left !== undefined && left <= 2
            ? `That code isn't right. ${left} ${left === 1 ? 'attempt' : 'attempts'} left before this link locks.`
            : "That code isn't right. Check it and try again.",
        )
      } else setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="qs-sg-card">
      <IntroCard view={view} />
      <form className="qs-sg-step" onSubmit={submit} noValidate>
        <TextField
          label="Access code"
          size="lg"
          leadingIcon={<KeyRound size={16} />}
          hint={`${sender} should have given you this separately.`}
          error={error ?? undefined}
          autoComplete="one-time-code"
          autoCapitalize="off"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
        <Button type="submit" variant="primary" size="lg" loading={busy} block>
          Continue
        </Button>
      </form>
    </div>
  )
}
