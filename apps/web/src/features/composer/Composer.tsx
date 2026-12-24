import type { Envelope, SendProblem } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Send } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { envelopePath } from '../../app/routes'
import { isApiClientError, sendEnvelope } from '../../lib/api'
import { Button, plural, Stepper, type StepState } from '../../ui'
import { envelopeKey } from '../envelope/queries'
import { putEmbeddedDelivery } from './api'
import { ComposerBar } from './ComposerBar'
import { ComposerFooter } from './ComposerFooter'
import { FieldsStep } from './fields/FieldsStep'
import { isCompleteRecipient, signersOf } from './model'
import { useSms } from './recipients/useSms'
import { useReminders } from './settings/useReminders'
import { DocumentsStep } from './steps/DocumentsStep'
import { RecipientsStep } from './steps/RecipientsStep'
import { ReviewStep } from './steps/ReviewStep'
import { ComposerStore, useComposerStore } from './store'
import { SummaryPanel } from './SummaryPanel'
import { draftProblems, sendProblemMessage, stepHasBlocking, STEPS, type Problem, type StepId } from './validation'
import './composer.css'

const SEND_CODES = new Set(['no_documents', 'no_signers', 'signer_without_signature_field', 'field_out_of_bounds', 'too_many_pages', 'too_many_signers', 'email_not_verified'])
const isSendProblems = (d: unknown): d is SendProblem[] =>
  Array.isArray(d) && d.length > 0 && d.every((p) => !!p && typeof p === 'object' && SEND_CODES.has((p as { code?: string }).code ?? ''))

const NEXT_HINT: Record<StepId, string> = { documents: 'Next: recipients', recipients: 'Next: place fields', fields: 'Next: review and send', review: '' }

/** The envelope builder (DESIGN.md §5.6, §1.4): slim header, step body, sticky footer with the one primary action. */
export function Composer({ envelope }: { envelope: Envelope }) {
  const [store] = useState(() => new ComposerStore(envelope))
  const { draft, status, problem } = useComposerStore(store)
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const reminders = useReminders(envelope.id)
  const sms = useSms(envelope.id)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [serverProblems, setServerProblems] = useState<Problem[]>([])
  const [quotaHit, setQuotaHit] = useState(false)
  const [acknowledgedKey, setAcknowledgedKey] = useState<string | null>(null)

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
  // Acknowledging covers the warnings shown at the time: a new warning needs a fresh tick.
  const warningKey = problems.filter((p) => !p.blocking).map((p) => p.message).join('|')
  const acknowledged = acknowledgedKey === warningKey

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
    document.querySelector('.qsc-body')?.scrollTo({ top: 0 })
  }

  const leave = async () => {
    await Promise.all([store.flush().catch(() => undefined), reminders.flush().catch(() => undefined)])
    void queryClient.invalidateQueries({ queryKey: ['envelopes'] })
    navigate('/dashboard')
  }

  /** SMS and embedded settings are keyed by recipient id: save the row first. */
  const ensureId = useCallback(
    async (key: string) => {
      const known = store.draft.recipients.find((r) => r.key === key)?.id
      if (known) return known
      await store.flush().catch(() => undefined)
      const id = store.draft.recipients.find((r) => r.key === key)?.id
      if (!id) throw new Error('Add their name and a valid email first.')
      return id
    },
    [store],
  )
  const setEmbedded = useCallback(
    async (recipientId: string, embedded: boolean) => {
      const res = await putEmbeddedDelivery(store.draft.envelopeId, recipientId, embedded)
      // Not part of the recipients PUT: patch the local row without marking it dirty.
      store.update((d) => ({ ...d, recipients: d.recipients.map((r) => (r.id === recipientId ? { ...r, delivery: res.delivery } : r)) }), [])
    },
    [store],
  )

  const send = async () => {
    setSending(true)
    setSendError(null)
    setServerProblems([])
    try {
      await store.flush()
      await reminders.flush()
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
  const prevStep = STEPS[stepIndex - 1]?.id
  const blocking = problems.some((p) => p.blocking)
  const hasWarnings = problems.some((p) => !p.blocking)
  const people = draft.recipients.length
  const fieldsLeft = step === 'fields' ? problems.filter((p) => p.step === 'fields' && p.blocking).length : 0

  const primary = nextStep ? (
    <Button variant="primary" disabled={nextDisabled} trailingIcon={<ArrowRight size={16} aria-hidden />} onClick={() => void go(nextStep)}>
      Continue
    </Button>
  ) : (
    <Button
      variant="primary"
      loading={sending}
      disabled={blocking || quotaHit || (hasWarnings && !acknowledged)}
      leadingIcon={<Send size={16} aria-hidden />}
      onClick={() => void send()}
    >
      Send envelope
    </Button>
  )
  const hint =
    step === 'review'
      ? blocking
        ? 'Fix the items above to send'
        : people
          ? `Goes to ${plural(people, 'person', 'people')}`
          : undefined
      : fieldsLeft
        ? `${plural(fieldsLeft, 'signer')} still need${fieldsLeft === 1 ? 's' : ''} a signature field`
        : NEXT_HINT[step]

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
      />
      {status === 'closed' && (
        <div className="qsc-closed" role="alert">
          {problem} <a href={envelopePath(draft.envelopeId)}>Open the envelope</a>
        </div>
      )}
      <div className={`qsc-body step-${step}`}>
        {(step === 'documents' || step === 'recipients') && (
          <div className="qsc-flow">
            <div className="qsc-flow-main">
              {step === 'documents' ? (
                <DocumentsStep store={store} documents={draft.documents} />
              ) : (
                <RecipientsStep
                  store={store}
                  recipients={draft.recipients}
                  meta={draft.meta}
                  fieldCount={(key) => draft.fields.filter((f) => f.recipientKey === key).length}
                  ensureId={ensureId}
                  sms={sms}
                  setEmbedded={setEmbedded}
                  reminders={reminders}
                />
              )}
            </div>
            <div className="qsc-flow-aside">
              <SummaryPanel draft={draft} reminders={reminders.settings} />
            </div>
          </div>
        )}
        {step === 'fields' && <FieldsStep store={store} documents={draft.documents} recipients={draft.recipients} fields={draft.fields} />}
        {step === 'review' && (
          <ReviewStep
            draft={draft}
            problems={problems}
            sendError={sendError}
            quotaHit={quotaHit}
            reminders={reminders.settings}
            sms={sms}
            acknowledged={acknowledged}
            onAcknowledge={(on) => setAcknowledgedKey(on ? warningKey : null)}
            onFix={(s) => void go(s)}
          />
        )}
      </div>
      <ComposerFooter onBack={prevStep ? () => void go(prevStep) : undefined} hint={hint} primary={primary} />
    </div>
  )
}
