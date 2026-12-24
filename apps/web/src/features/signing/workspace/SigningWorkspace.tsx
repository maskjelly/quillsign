import type { MarkMethod, SignerField, SignerView, SubmitSigningRequest, SubmitSigningResponse } from '@quillsign/core'
import { ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SavedMark } from '../../../components/pdf/types'
import { isApiClientError } from '../../../lib/api'
import { BusyOverlay, Button, Menu, Notice, plural, type MenuItem } from '../../../ui'
import { BrandMark } from '../components/BrandMark'
import { useEmbedded } from '../embedded'
import { SignerFooter } from '../components/SignerFooter'
import { FinishDialog } from '../dialogs/FinishDialog'
import {
  draftValues, emptyDraft, fieldName, isMarkKind, timeZone, valueOf, type MarkKind,
  type SigningDraft,
} from '../model'
import type { SignerApi } from '../signerApi'
import { PHONE_QUERY, prefersReducedMotion, useMediaQuery } from '../useMediaQuery'
import { AdoptDialog } from './AdoptDialog'
import { DocumentPages } from './DocumentPages'
import { fitMark } from './marks'
import { SignerNavBar } from './SignerNavBar'
import { TextFieldSheet } from './TextFieldSheet'
import { useFitScale } from './useFitScale'
import { useGuidedNav } from './useGuidedNav'
import { downloadOriginal, useSignerPdfs } from './usePdfs'

interface Props {
  view: SignerView
  api: SignerApi
  token: string
  onSubmitted: (res: SubmitSigningResponse) => void
  onDecline: () => void
  onDisclosure: () => void
  onHelp: () => void
  /** The documents are loaded and the signer can act (embedded 'ready'). */
  onReady?: () => void
  /** Loading or submitting failed (embedded 'error'). */
  onError?: (err: unknown) => void
}

function submitError(err: unknown): string {
  if (isApiClientError(err, 'not_your_turn')) return "It isn't your turn to sign yet. We'll email you when it is."
  if (isApiClientError(err, 'token_expired') || isApiClientError(err, 'envelope_closed'))
    return 'This document is no longer open for signing. Reload the page to see why.'
  return err instanceof Error ? err.message : 'Something went wrong. Your entries are still here; try again.'
}

/** The document + guided signing screen (task #15 + #28, DESIGN.md §5.8.3–5.8.5). */
export function SigningWorkspace({ view, api, token, onSubmitted, onDecline, onDisclosure, onHelp, onReady, onError }: Props) {
  const phone = useMediaQuery(PHONE_QUERY)
  const embedded = useEmbedded()
  const primaryRef = useRef<HTMLButtonElement>(null)
  const wellRef = useRef<HTMLElement>(null)
  const [draft, setDraft] = useState<SigningDraft>(emptyDraft)
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [started, setStarted] = useState(false)
  const [arrival, setArrival] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const [adopt, setAdopt] = useState<{ kind: MarkKind; targetId: string } | null>(null)
  const [rotateHintShown, setRotateHintShown] = useState(false)
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [finishOpen, setFinishOpen] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [finishError, setFinishError] = useState<string | null>(null)

  const docs = useSignerPdfs(api, token, view.documents)
  const maxPageWidth = useMemo(() => Math.max(0, ...view.documents.flatMap((d) => d.pages.map((p) => p.width))), [view.documents])
  const scale = useFitScale(wellRef, maxPageWidth)
  const nav = useGuidedNav(view.fields, view.documents, draft, currentId, started)
  const byId = useMemo(() => new Map(view.fields.map((f) => [f.id, f])), [view.fields])

  // Embedded host events: 'ready' once every document is loaded, 'error' (load_failed) if one cannot be.
  const loaded = docs.length > 0 && docs.every((d) => d.pdf)
  const loadError = docs.find((d) => d.error)?.error
  useEffect(() => {
    if (loaded) onReady?.()
    else if (loadError) onError?.(loadError)
  }, [loaded, loadError, onReady, onError])

  // Unsaved entries: warn before leaving (nothing is saved until "Finish signing").
  const dirty = Object.keys(draft.values).length > 0 || Object.keys(draft.applied).length > 0
  useEffect(() => {
    if (!dirty || finishing) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty, finishing])

  const describe = useCallback(
    (f: SignerField) => {
      const pos = nav.positionOf(f)
      return pos ? `Field ${pos} of ${nav.required.length}: ${fieldName(f)}, required` : `Optional field: ${fieldName(f)}`
    },
    [nav],
  )

  /** Move to a field: 300ms smooth scroll to centre, focus, pulse once, announce. */
  const goTo = useCallback(
    (f: SignerField) => {
      setStarted(true)
      setCurrentId(f.id)
      setArrival((n) => n + 1)
      setAnnouncement(describe(f))
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-field-id="${CSS.escape(f.id)}"]`)
        if (!el) return
        el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center', inline: 'nearest' })
        el.focus({ preventScroll: true })
      })
    },
    [describe],
  )

  const setValue = (f: SignerField, value: string) => setDraft((d) => ({ ...d, values: { ...d.values, [f.id]: value } }))

  const applyMark = (f: SignerField) => {
    setDraft((d) => ({ ...d, applied: { ...d.applied, [f.id]: true } }))
    setAnnouncement(`${fieldName(f)} ${f.kind === 'signature' ? 'signed' : 'initialled'}.`)
  }

  const activate = (f: SignerField) => {
    setStarted(true)
    setCurrentId(f.id)
    if (isMarkKind(f.kind)) {
      if (!draft.marks[f.kind]) setAdopt({ kind: f.kind, targetId: f.id })
      else if (!draft.applied[f.id]) applyMark(f)
    } else if (f.kind === 'checkbox') {
      const next = valueOf(f, draft) === 'true' ? 'false' : 'true'
      setValue(f, next)
      setAnnouncement(`${fieldName(f)} ${next === 'true' ? 'checked' : 'unchecked'}.`)
    } else if (phone) setSheetId(f.id)
  }

  const onFocusField = (f: SignerField) => {
    setStarted(true)
    if (f.id !== currentId) {
      setCurrentId(f.id)
      setAnnouncement(describe(f))
    }
  }

  const clear = (f: SignerField) => {
    setDraft((d) => {
      const applied = { ...d.applied }
      delete applied[f.id]
      return { ...d, applied, values: isMarkKind(f.kind) ? d.values : { ...d.values, [f.id]: '' } }
    })
    setAnnouncement(`${fieldName(f)} cleared.`)
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field-id="${CSS.escape(f.id)}"]`)?.focus({ preventScroll: true }))
  }

  const onAdopt = async (mark: SavedMark, method: MarkMethod) => {
    if (!adopt) return
    const target = byId.get(adopt.targetId)
    setDraft((d) => ({
      ...d,
      marks: { ...d.marks, [adopt.kind]: { dataUrl: mark.dataUrl, aspect: mark.aspect, method } },
      applied: { ...d.applied, [adopt.targetId]: true },
    }))
    setAdopt(null)
    setRotateHintShown(true)
    if (target) {
      setAnnouncement(`${adopt.kind === 'signature' ? 'Signature' : 'Initials'} adopted. ${fieldName(target)} done.`)
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field-id="${CSS.escape(target.id)}"]`)?.focus({ preventScroll: true }))
    }
  }

  const primary = () => {
    if (nav.phase === 'start') {
      const first = nav.incomplete[0] ?? nav.steps[0]
      if (first) goTo(first)
      else setFinishOpen(true)
    } else if (nav.phase === 'next') {
      const next = nav.nextIncomplete()
      if (next) goTo(next)
    } else {
      setFinishError(null)
      setFinishOpen(true)
    }
  }

  /** Enter in a text field: on to the next field still to do, else to "Finish signing". */
  const onEnter = (f: SignerField) => {
    const next = nextAfter(f)
    if (next) goTo(next)
    else requestAnimationFrame(() => primaryRef.current?.focus())
  }

  const finishFromTopbar = () => {
    if (nav.phase === 'finish' || (!nav.incomplete.length && started)) {
      setFinishError(null)
      setFinishOpen(true)
      return
    }
    const first = nav.incomplete[0]
    if (first) {
      goTo(first)
      setAnnouncement(`${plural(nav.incomplete.length, 'required field')} left. ${describe(first)}`)
    } else setFinishOpen(true)
  }

  const submit = async () => {
    setFinishOpen(false)
    setFinishing(true)
    setFinishError(null)
    try {
      const own = view.fields.filter((f) => f.mine)
      const body: SubmitSigningRequest = { values: draftValues(view.fields, draft), timeZone: timeZone() }
      for (const kind of ['signature', 'initials'] as const) {
        const mark = draft.marks[kind]
        if (mark && own.some((f) => f.kind === kind)) body[kind] = { method: mark.method, imagePng: await fitMark(mark.dataUrl) }
      }
      const res = await api.submit(body)
      onSubmitted(res)
    } catch (err) {
      setFinishing(false)
      setFinishError(submitError(err))
      onError?.(err)
    }
  }

  const sheetField = sheetId ? byId.get(sheetId) : undefined
  const sheetNext = sheetField ? nextAfter(sheetField) : null
  function nextAfter(f: SignerField): SignerField | null {
    const rest = nav.incomplete.filter((x) => x.id !== f.id)
    if (!rest.length) return null
    const idx = nav.steps.indexOf(f)
    return rest.find((x) => nav.steps.indexOf(x) > idx) ?? rest[0]!
  }

  const actions: MenuItem[] = [
    ...(phone ? [{ label: 'Previous field', onSelect: () => nav.previous && goTo(nav.previous), disabled: !nav.previous }] : []),
    ...view.documents.map((d) => ({
      label: view.documents.length > 1 ? `Download original: ${d.filename}` : 'Download original',
      onSelect: () => void downloadOriginal(api, d).catch(() => setAnnouncement("Couldn't download the document. Try again.")),
    })),
    { label: 'View disclosure', onSelect: onDisclosure },
    { label: 'Help', onSelect: onHelp },
    { label: 'Decline to sign…', onSelect: onDecline, tone: 'danger' as const },
  ]

  const current = nav.current
  const nextTarget = nav.phase === 'next' ? nav.nextIncomplete() : null

  return (
    <div className="qs-sg-workspace">
      <header className={`qs-sg-topbar is-doc${embedded ? ' is-embedded' : ''}${view.branding?.accentColor ? ' is-branded' : ''}`}>
        {!embedded && <BrandMark branding={view.branding} senderName={view.sender.name} compact={phone} />}
        <div className="qs-sg-topbar-title">
          <span className="qs-sg-topbar-doc" title={view.envelope.title}>{view.envelope.title}</span>
          <span className="qs-sg-topbar-from">From {view.sender.name}</span>
        </div>
        {phone ? (
          <Menu label="More actions" items={actions} size="lg" />
        ) : (
          <>
            <Menu label="Other actions" items={actions} trigger={<>Other actions <ChevronDown size={14} aria-hidden /></>} />
            <Button variant="secondary" onClick={finishFromTopbar}>
              Finish
            </Button>
          </>
        )}
      </header>

      <main ref={wellRef} className="qs-sg-well" aria-label="Document">
        <DocumentPages
          docs={docs}
          ordered={nav.ordered}
          scale={scale}
          draft={draft}
          currentId={currentId}
          arrival={arrival}
          sheetInput={phone}
          onActivate={activate}
          onFocusField={onFocusField}
          onText={setValue}
          onClear={clear}
          onEnter={onEnter}
          senderName={view.sender.name}
        />
        <SignerFooter onDisclosure={onDisclosure} onHelp={onHelp} whiteLabel={view.branding?.whiteLabel === true} />
      </main>

      {finishError && (
        <div className="qs-sg-submit-error">
          <Notice tone="error" title="Couldn't finish signing" onDismiss={() => setFinishError(null)}>
            {finishError}
          </Notice>
        </div>
      )}

      <SignerNavBar
        phase={nav.phase}
        requiredTotal={nav.required.length}
        requiredDone={nav.done}
        current={current ? { position: nav.positionOf(current), name: fieldName(current) } : null}
        nextName={nextTarget ? fieldName(nextTarget) : null}
        canPrevious={!!nav.previous}
        optionalLeft={nav.optionalLeft.length}
        onPrimary={primary}
        onPrevious={() => nav.previous && goTo(nav.previous)}
        onReviewOptional={() => nav.optionalLeft[0] && goTo(nav.optionalLeft[0])}
        primaryRef={primaryRef}
      />

      <div className="qs-sg-sr-only" aria-live="polite" role="status">
        {announcement}
      </div>

      {adopt && (
        <AdoptDialog
          kind={adopt.kind}
          name={view.recipient.name}
          showRotateHint={phone && !rotateHintShown && matchMedia('(orientation: portrait)').matches}
          onCancel={() => setAdopt(null)}
          onAdopt={(m, method) => void onAdopt(m, method)}
        />
      )}

      {sheetField && (
        <TextFieldSheet
          key={sheetField.id}
          field={sheetField}
          initial={valueOf(sheetField, draft)}
          hasNext={!!sheetNext}
          onClose={() => setSheetId(null)}
          onSave={(v) => {
            setValue(sheetField, v)
            setSheetId(null)
          }}
          onNext={(v) => {
            setValue(sheetField, v)
            setSheetId(null)
            const target = sheetNext
            if (target) goTo(target)
          }}
        />
      )}

      <FinishDialog open={finishOpen} title={view.envelope.title} onCancel={() => setFinishOpen(false)} onConfirm={() => void submit()} />

      {finishing && <BusyOverlay message="Signing…" />}
    </div>
  )
}
