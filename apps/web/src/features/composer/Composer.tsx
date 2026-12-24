import type { Envelope, SendProblem } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Send } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { envelopePath } from '../../app/routes'
import { isApiClientError, sendEnvelope } from '../../lib/api'
import { Button, plural, Stepper, type StepState } from '../../ui'
import { envelopeKey } from '../envelope/queries'
import { ComposerBar } from './ComposerBar'
import { FieldsStep } from './fields/FieldsStep'
import { isCompleteRecipient, signersOf } from './model'
import { DocumentsStep } from './steps/DocumentsStep'
import { RecipientsStep } from './steps/RecipientsStep'
import { ReviewStep } from './steps/ReviewStep'
import { ComposerStore, useComposerStore } from './store'
import { draftProblems, sendProblemMessage, stepHasBlocking, STEPS, type Problem, type StepId } from './validation'
import './composer.css'

const SEND_CODES = new Set(['no_documents', 'no_signers', 'signer_without_signature_field', 'field_out_of_bounds', 'too_many_pages', 'too_many_signers', 'email_not_verified'])
const isSendProblems = (d: unknown): d is SendProblem[] =>
  Array.isArray(d) && d.length > 0 && d.every((p) => !!p && typeof p === 'object' && SEND_CODES.has((p as { code?: string }).code ?? ''))

/** The envelope builder workspace (DESIGN.md §5.6) for a draft envelope. */
export function Composer({ envelope }: { envelope: Envelope }) {
  const [store] = useState(() => new ComposerStore(envelope))
  const { draft, status, problem } = useComposerStore(store)
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [serverProblems, setServerProblems] = useState<Problem[]>([])
  const [quotaHit, setQuotaHit] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const signers = signersOf(draft.recipients)
  const hasDocs = draft.documents.length > 0
  const hasSigner = signers.some(isCompleteRecipient)
  const reachable = (s: StepId) => s === 'documents' || (s === 'recipients' ? hasDocs : hasDocs && hasSigner)
  const requested = (params.get('step') as StepId | null) ?? 'documents'
  const step: StepId = STEPS.some((s) => s.id === requested) && reachable(requested) ? requested : hasDocs ? 'recipients' : 'documents'
  const stepIndex = STEPS.findIndex((s) => s.id === step)

  const problems = useMemo(() => {
    const local = draftProblems(draft)
    return [...local, ...serverProblems.filter((p) => !local.some((l) => l.message === p.message))]
  }, [draft, serverProblems])

  // Leaving with unsaved edits: the browser asks first.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (store.getSnapshot().status !== 'saved' && store.getSnapshot().status !== 'closed') e.preventDefault()
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      void store.flush().catch(() => undefined)
      store.dispose()
    }
  }, [store])

  const go = async (next: StepId) => {
    if (next === step) return
    // Fields need saved recipients (they reference recipient ids).
    if (next === 'fields' || next === 'review') await store.flush().catch(() => undefined)
    setParams((p) => {
      const q = new URLSearchParams(p)
      q.set('step', next)
      return q
    })
    window.scrollTo({ top: 0 })
  }

  const leave = async () => {
    setLeaving(true)
    await store.flush().catch(() => undefined)
    void queryClient.invalidateQueries({ queryKey: ['envelopes'] })
    navigate('/dashboard')
  }

  const send = async () => {
    setSending(true)
    setSendError(null)
    setServerProblems([])
    try {
      await store.flush()
      const sent = await sendEnvelope(draft.envelopeId, { subject: draft.meta.subject.trim() || null, message: draft.meta.message.trim() || null })
      queryClient.setQueryData(envelopeKey(sent.id), sent)
      void queryClient.invalidateQueries({ queryKey: ['envelopes'] })
      const n = sent.recipients.filter((r) => r.role === 'signer').length
      navigate(envelopePath(sent.id), { state: { flash: `Sent to ${plural(n, 'person', 'people')}` } })
    } catch (err) {
      if (isApiClientError(err) && isSendProblems(err.details)) {
        setServerProblems(err.details.map((p) => sendProblemMessage(p, draft)))
      } else if (isApiClientError(err, 'quota_exceeded')) {
        setQuotaHit(true)
      } else {
        setSendError(err instanceof Error ? err.message : 'Couldn’t send the envelope. Try again.')
      }
      setSending(false)
    }
  }

  const isComplete = (s: StepId) =>
    s === 'documents'
      ? hasDocs
      : s === 'recipients'
        ? hasSigner && draft.recipients.every(isCompleteRecipient)
        : s === 'fields'
          ? hasSigner && !stepHasBlocking(problems, 'fields')
          : false
  const nextDisabled = step === 'documents' ? !hasDocs : step === 'recipients' ? !hasSigner : false
  const nextStep = STEPS[stepIndex + 1]?.id
  const blocking = problems.some((p) => p.blocking)

  return (
    <div className="qsc-composer">
      <ComposerBar
        title={draft.meta.title}
        onTitle={(title) => store.setMeta({ title })}
        status={status}
        problem={problem}
        onBack={() => void leave()}
        stepper={
          <Stepper
            label="Envelope steps"
            steps={STEPS.map((s, i) => {
              const state: StepState =
                s.id === step ? 'current' : i < stepIndex && stepHasBlocking(problems, s.id) ? 'error' : isComplete(s.id) ? 'complete' : 'upcoming'
              return { label: s.label, state, onClick: reachable(s.id) ? () => void go(s.id) : undefined }
            })}
          />
        }
        actions={
          <>
            <Button variant="secondary" loading={leaving} onClick={() => void leave()} className="qsc-save-close">
              Save &amp; close
            </Button>
            {nextStep ? (
              <Button variant="primary" disabled={nextDisabled} trailingIcon={<ArrowRight size={16} aria-hidden />} onClick={() => void go(nextStep)}>
                Next
              </Button>
            ) : (
              <Button variant="primary" loading={sending} disabled={blocking || quotaHit} leadingIcon={<Send size={16} aria-hidden />} onClick={() => void send()}>
                Send
              </Button>
            )}
          </>
        }
      />
      {status === 'closed' && (
        <div className="qsc-closed" role="alert">
          {problem} <a href={envelopePath(draft.envelopeId)}>Open the envelope</a>
        </div>
      )}
      <div className={`qsc-body step-${step}`}>
        {step === 'documents' && <DocumentsStep store={store} documents={draft.documents} />}
        {step === 'recipients' && (
          <RecipientsStep
            store={store}
            recipients={draft.recipients}
            meta={draft.meta}
            fieldCount={(key) => draft.fields.filter((f) => f.recipientKey === key).length}
          />
        )}
        {step === 'fields' && <FieldsStep store={store} documents={draft.documents} recipients={draft.recipients} fields={draft.fields} />}
        {step === 'review' && (
          <ReviewStep
            draft={draft}
            problems={problems}
            sendError={sendError}
            quotaHit={quotaHit}
            sending={sending}
            onSend={() => void send()}
            onFix={(s) => void go(s)}
          />
        )}
      </div>
    </div>
  )
}
