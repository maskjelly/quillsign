import type { Template } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, Send } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ROUTES, templateUsePath } from '../../../app/routes'
import { Button, plural, Stepper, useToast, type StepState } from '../../../ui'
import { ComposerBar } from '../../composer/ComposerBar'
import { ComposerFooter } from '../../composer/ComposerFooter'
import { FieldsStep } from '../../composer/fields/FieldsStep'
import { templateDocumentUrl } from '../api'
import { templateKey, templatesKey } from '../queries'
import { DocumentsStep } from './DocumentsStep'
import { RolesStep } from './RolesStep'
import { roleProblems, rolesAsRecipients, TemplateStore, useTemplateStore } from './store'
import '../../composer/composer.css'

const STEPS = [
  { id: 'documents', label: 'Documents' },
  { id: 'roles', label: 'Roles' },
  { id: 'fields', label: 'Fields' },
] as const
type StepId = (typeof STEPS)[number]['id']
const NEXT_HINT: Record<StepId, string> = { documents: 'Next: roles', roles: 'Next: place fields', fields: 'Changes save as you go' }

/** The template editor: the composer's workspace (bar, stepper, documents + Fields steps, footer) on a template's draft. Rendered in the shell's focus layout (#183). */
export function TemplateEditor({ template }: { template: Template }) {
  const [store] = useState(() => new TemplateStore(template))
  const { draft, status, problem } = useTemplateStore(store)
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [leaving, setLeaving] = useState<'close' | 'use' | null>(null)

  const recipients = useMemo(() => rolesAsRecipients(draft.roles), [draft.roles])
  const hasDocs = draft.documents.length > 0
  const hasSigner = draft.roles.some((r) => r.role === 'signer' && r.name.trim())
  const rolesValid = draft.roles.length > 0 && roleProblems(draft.roles).size === 0
  const reachable = (s: StepId) => s === 'documents' || (s === 'roles' ? hasDocs : hasDocs && hasSigner && rolesValid)
  const requested = params.get('step') as StepId | null
  const fallback: StepId = !hasDocs ? 'documents' : !rolesValid || !hasSigner ? 'roles' : 'fields'
  // Without ?step, open where the template left off (decided once, so a first upload doesn't jump ahead).
  const [initialStep] = useState<StepId>(() => (template.documents.length ? (template.roles.length ? 'fields' : 'roles') : 'documents'))
  const wanted = requested ?? initialStep
  const step: StepId = STEPS.some((s) => s.id === wanted) && reachable(wanted) ? wanted : fallback
  const stepIndex = STEPS.findIndex((s) => s.id === step)

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      const s = store.getSnapshot().status
      if (s !== 'saved' && s !== 'closed') e.preventDefault()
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
    if (next === 'fields') await store.flush().catch(() => undefined)
    setParams((p) => {
      const q = new URLSearchParams(p)
      q.set('step', next)
      return q
    })
    document.querySelector('.qsc-body')?.scrollTo({ top: 0 })
  }

  const leave = async (to: 'close' | 'use') => {
    setLeaving(to)
    try {
      await store.flush()
    } catch {
      setLeaving(null)
      return // the bar shows why it couldn't save
    }
    void queryClient.invalidateQueries({ queryKey: templatesKey })
    queryClient.removeQueries({ queryKey: templateKey(draft.templateId) })
    if (to === 'use') navigate(templateUsePath(draft.templateId))
    else {
      toast({ message: `Saved “${draft.meta.title.trim() || 'Untitled template'}”`, tone: 'success' })
      navigate(ROUTES.templates)
    }
  }

  const signatureMissing = draft.roles.some((r) => r.role === 'signer' && !draft.fields.some((f) => f.recipientKey === r.key && f.kind === 'signature'))
  const isComplete = (s: StepId) => (s === 'documents' ? hasDocs : s === 'roles' ? rolesValid && hasSigner : hasSigner && !signatureMissing)
  const nextStep = STEPS[stepIndex + 1]?.id
  const prevStep = STEPS[stepIndex - 1]?.id
  const nextDisabled = step === 'documents' ? !hasDocs : step === 'roles' ? !(rolesValid && hasSigner) : false
  const rolesLeft = step === 'fields' ? draft.roles.filter((r) => r.role === 'signer' && !draft.fields.some((f) => f.recipientKey === r.key && f.kind === 'signature')).length : 0
  const hint = rolesLeft
    ? `${plural(rolesLeft, 'role')} still need${rolesLeft === 1 ? 's' : ''} a signature field`
    : NEXT_HINT[step]

  return (
    <div className="qsc-composer qst-editor">
      <ComposerBar
        title={draft.meta.title}
        onTitle={(title) => store.setMeta({ title })}
        status={status}
        problem={problem}
        backLabel="Templates"
        noun="template"
        onBack={() => void leave('close')}
        stepper={
          <Stepper
            label="Template steps"
            steps={STEPS.map((s, i) => {
              const state: StepState = s.id === step ? 'current' : isComplete(s.id) ? 'complete' : i < stepIndex ? 'error' : 'upcoming'
              return { label: s.label, state, onClick: reachable(s.id) ? () => void go(s.id) : undefined }
            })}
          />
        }
        actions={
          !nextStep && (
            <Button variant="secondary" size="sm" loading={leaving === 'use'} leadingIcon={<Send size={16} aria-hidden />} onClick={() => void leave('use')}>
              Use template
            </Button>
          )
        }
      />
      {status === 'closed' && (
        <div className="qsc-closed" role="alert">
          {problem} <a href={ROUTES.templates}>Back to templates</a>
        </div>
      )}
      <div className={`qsc-body step-${step}`}>
        {step === 'documents' && <DocumentsStep store={store} documents={draft.documents} />}
        {step === 'roles' && (
          <RolesStep store={store} roles={draft.roles} meta={draft.meta} fieldCount={(key) => draft.fields.filter((f) => f.recipientKey === key).length} />
        )}
        {step === 'fields' && (
          <FieldsStep
            store={store}
            documents={draft.documents}
            recipients={recipients}
            fields={draft.fields}
            documentUrl={(docId) => templateDocumentUrl(draft.templateId, docId)}
          />
        )}
      </div>
      <ComposerFooter
        onBack={prevStep ? () => void go(prevStep) : undefined}
        hint={hint}
        primary={
          nextStep ? (
            <Button variant="primary" disabled={nextDisabled} trailingIcon={<ArrowRight size={16} aria-hidden />} onClick={() => void go(nextStep)}>
              Continue
            </Button>
          ) : (
            <Button variant="primary" loading={leaving === 'close'} leadingIcon={<Check size={16} aria-hidden />} onClick={() => void leave('close')}>
              Save template
            </Button>
          )
        }
      />
    </div>
  )
}
