import type { DocumentInfo, FieldKind } from '@quillsign/core'
import { Minus, Plus, TriangleExclamationPoint } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FieldKindIcon } from '../../../components/pdf/FieldKindIcon'
import { PdfPage } from '../../../components/pdf/PdfPage'
import { FIELD_KIND_META, FIELD_KINDS, recipientColorStyle, recipientInitials } from '../../../components/pdf/recipients'
import { useRemotePdf } from '../../../components/pdf/useRemotePdf'
import { documentPreviewUrl } from '../../../lib/api'
import { IconButton, Kbd, Notice } from '../../../ui'
import { RecipientDot } from '../../envelope/kit'
import { isCompleteRecipient, isCycledColor, signersOf, tempKey, type DraftField, type DraftRecipient } from '../model'
import { BuilderFieldBox } from './BuilderFieldBox'
import { Inspector } from './Inspector'
import { clampBox, defaultRequired, placeAt } from './placement'

const isTyping = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')

/**
 * Step 3 — Fields (DESIGN.md §5.6, task #29): pick the active signer, pick a field type, click the page.
 * Fields use recipient colours + initials chips; the inspector edits the selection or shows which
 * signers still lack a signature field.
 */
/** What the Fields step needs from its builder store: the composer's ComposerStore, or the template editor's. */
export interface FieldsStepStore {
  readonly draft: { fields: DraftField[]; envelopeId?: string }
  setFields(fn: (fs: DraftField[]) => DraftField[]): void
}

export function FieldsStep({
  store,
  documents,
  recipients,
  fields,
  documentUrl,
}: {
  store: FieldsStepStore
  documents: DocumentInfo[]
  recipients: DraftRecipient[]
  fields: DraftField[]
  /** PDF preview URL per document; defaults to the envelope's (store.draft.envelopeId). */
  documentUrl?: (documentId: string) => string
}) {
  const signers = useMemo(() => signersOf(recipients).filter(isCompleteRecipient), [recipients])
  const [activeKey, setActiveKey] = useState<string | null>(signers[0]?.key ?? null)
  const [tool, setTool] = useState<FieldKind | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [scale, setScale] = useState(1.2)
  const clipboard = useRef<DraftField | null>(null)
  const viewerRef = useRef<HTMLDivElement>(null)

  const active = signers.find((s) => s.key === activeKey) ?? signers[0] ?? null
  const selected = fields.find((f) => f.key === selectedKey) ?? null

  // Fit the widest page to the viewer once; zoom is the user's afterwards.
  const initialDocuments = useRef(documents)
  const fitScale = useCallback((docs: DocumentInfo[]) => {
    const widest = Math.max(...docs.flatMap((d) => d.pages.map((p) => p.width)), 1)
    const avail = (viewerRef.current?.clientWidth ?? 800) - 80
    return Math.max(0.5, Math.min(1.6, avail / widest))
  }, [])
  useLayoutEffect(() => setScale(fitScale(initialDocuments.current)), [fitScale])
  const fitWidth = () => setScale(fitScale(documents))

  const update = useCallback((key: string, patch: Partial<DraftField>) => store.setFields((fs) => fs.map((f) => (f.key === key ? { ...f, ...patch } : f))), [store])
  const remove = useCallback(
    (key: string) => {
      store.setFields((fs) => fs.filter((f) => f.key !== key))
      setSelectedKey((s) => (s === key ? null : s))
    },
    [store],
  )

  const pageSize = useCallback(
    (docId: string, page: number) => documents.find((d) => d.id === docId)?.pages[page] ?? { width: 612, height: 792 },
    [documents],
  )

  const addCopy = useCallback(
    (src: DraftField, offset = 12) => {
      const box = clampBox({ x: src.x + offset, y: src.y + offset, w: src.w, h: src.h }, pageSize(src.documentId, src.page))
      const copy: DraftField = { ...src, ...box, key: tempKey(), id: undefined }
      store.setFields((fs) => [...fs, copy])
      setSelectedKey(copy.key)
    },
    [store, pageSize],
  )

  const place = (documentId: string, page: number, cx: number, cy: number) => {
    if (!tool || !active) return
    const box = placeAt(tool, cx, cy, pageSize(documentId, page))
    const field: DraftField = {
      key: tempKey(),
      recipientKey: active.key,
      documentId,
      kind: tool,
      page,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      required: defaultRequired(tool),
      label: null,
      fontSize: box.fontSize,
    }
    store.setFields((fs) => [...fs, field])
    setSelectedKey(field.key)
    setTool(null)
  }

  const selectField = useCallback(
    (key: string) => {
      setSelectedKey(key)
      setTool(null)
      const f = store.draft.fields.find((x) => x.key === key)
      if (f) setActiveKey(f.recipientKey)
    },
    [store],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || document.querySelector('[role="dialog"]')) return
      const mod = e.metaKey || e.ctrlKey
      const sel = store.draft.fields.find((f) => f.key === selectedKey)
      if (e.key === 'Escape') {
        setTool(null)
        setSelectedKey(null)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        e.preventDefault()
        remove(sel.key)
      } else if (e.key.startsWith('Arrow') && sel) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        update(sel.key, clampBox({ x: sel.x + dx, y: sel.y + dy, w: sel.w, h: sel.h }, pageSize(sel.documentId, sel.page)))
      } else if (mod && e.key.toLowerCase() === 'c' && sel) {
        clipboard.current = sel
      } else if (mod && e.key.toLowerCase() === 'v' && clipboard.current) {
        e.preventDefault()
        addCopy(clipboard.current)
        clipboard.current = { ...clipboard.current, x: clipboard.current.x + 12, y: clipboard.current.y + 12 }
      } else if (mod && e.key.toLowerCase() === 'd' && sel) {
        e.preventDefault()
        addCopy(sel)
      } else if (!mod && !e.altKey && /^[1-8]$/.test(e.key)) {
        const s = signers[Number(e.key) - 1]
        if (s) setActiveKey(s.key)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, selectedKey, signers, remove, update, addCopy, pageSize])

  const byKey = useMemo(() => new Map(recipients.map((r) => [r.key, r])), [recipients])
  const countFor = (key: string) => fields.filter((f) => f.recipientKey === key).length
  const hasSignature = (key: string) => fields.some((f) => f.recipientKey === key && f.kind === 'signature')

  if (!signers.length) {
    return (
      <div className="qsc-step-page">
        <Notice tone="warning" title="Add a signer first">
          Fields belong to a signer. Go back to Recipients and add at least one person who signs.
        </Notice>
      </div>
    )
  }

  return (
    <div className={`qsc-fields${tool ? ' is-placing' : ''}`}>
      <aside className="qsc-fields-left" aria-label="Field tools">
        <section className="qsc-pane-section">
          <h2 className="qsc-pane-label">Placing fields for</h2>
          <div className="qsc-signer-pick" role="radiogroup" aria-label="Signer">
            {signers.map((s, i) => (
              <button
                key={s.key}
                type="button"
                role="radio"
                aria-checked={s.key === active?.key}
                className={`qsc-signer-option${s.key === active?.key ? ' on' : ''}`}
                style={recipientColorStyle(s.colorIndex)}
                onClick={() => setActiveKey(s.key)}
              >
                <RecipientDot colorIndex={s.colorIndex} dashed={isCycledColor(recipients, s.key)} />
                <span className="qsc-signer-name">{s.name || s.email || 'Unnamed signer'}</span>
                <span className="qsc-signer-count qs-tabular">
                  {hasSignature(s.key) ? (
                    countFor(s.key)
                  ) : (
                    <span className="qsc-check-warn" title={`${s.name || 'This signer'} has no signature field`}>
                      <TriangleExclamationPoint size={13} aria-hidden />
                      <span className="qs-visually-hidden">No signature field.</span>
                      {countFor(s.key)}
                    </span>
                  )}
                </span>
                {i < 8 && (
                  <span className="qsc-kbd-hint" aria-hidden>
                    <Kbd>{i + 1}</Kbd>
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>

        <section className="qsc-pane-section">
          <h2 className="qsc-pane-label">Fields</h2>
          <div className="qsc-palette" style={active ? recipientColorStyle(active.colorIndex) : undefined}>
            {FIELD_KINDS.map((k) => {
              const meta = FIELD_KIND_META[k]
              return (
                <button
                  key={k}
                  type="button"
                  className={`qsc-tool${tool === k ? ' on' : ''}`}
                  aria-pressed={tool === k}
                  title={meta.hint}
                  onClick={() => setTool((t) => (t === k ? null : k))}
                >
                  <FieldKindIcon kind={k} />
                  <span>{meta.label}</span>
                </button>
              )
            })}
          </div>
          <p className="qsc-pane-hint" aria-live="polite">
            {tool ? `Click on the page to place the ${FIELD_KIND_META[tool].label.toLowerCase()} field. Esc cancels.` : 'Pick a field, then click on the page.'}
          </p>
        </section>
      </aside>

      <main className="qsc-viewer" ref={viewerRef} onPointerDown={(e) => e.target === e.currentTarget && setSelectedKey(null)}>
        <div className="qsc-small-notice">
          <Notice tone="info">Placing fields works best on a larger screen.</Notice>
        </div>
        <div className="qsc-zoom" role="group" aria-label="Zoom">
          <IconButton label="Zoom out" tooltipPlacement="top" onClick={() => setScale((s) => Math.max(0.4, +(s - 0.2).toFixed(2)))}>
            <Minus size={15} aria-hidden />
          </IconButton>
          <span className="qs-tabular">{Math.round(scale * 100)}%</span>
          <IconButton label="Zoom in" tooltipPlacement="top" onClick={() => setScale((s) => Math.min(3, +(s + 0.2).toFixed(2)))}>
            <Plus size={15} aria-hidden />
          </IconButton>
          <span className="qsc-zoom-rule" aria-hidden />
          <button type="button" className="qsc-zoom-fit" onClick={fitWidth}>
            Fit width
          </button>
        </div>
        {documents.map((doc) => (
          <DocumentPages
            key={doc.id}
            url={documentUrl ? documentUrl(doc.id) : documentPreviewUrl(store.draft.envelopeId ?? '', doc.id)}
            doc={doc}
            showName={documents.length > 1}
            scale={scale}
            placing={!!tool}
            onPlace={(page, x, y) => place(doc.id, page, x, y)}
            onBackground={() => setSelectedKey(null)}
          >
            {(page) =>
              fields
                .filter((f) => f.documentId === doc.id && f.page === page)
                .map((f) => {
                  const r = byKey.get(f.recipientKey)
                  return (
                    <BuilderFieldBox
                      key={f.key}
                      field={f}
                      page={doc.pages[page]!}
                      scale={scale}
                      colorIndex={r?.colorIndex ?? 0}
                      initials={recipientInitials(r?.name ?? '', r?.email ?? '')}
                      recipientName={r?.name || r?.email || 'signer'}
                      cycled={isCycledColor(recipients, f.recipientKey)}
                      selected={f.key === selectedKey}
                      onSelect={() => selectField(f.key)}
                      onChange={(patch) => update(f.key, patch)}
                      onDelete={() => remove(f.key)}
                    />
                  )
                })
            }
          </DocumentPages>
        ))}
      </main>

      <aside className={`qsc-inspector${selected ? ' has-selection' : ''}`} aria-label="Inspector">
        <Inspector
          field={selected}
          signers={signers}
          fields={fields}
          onChange={(patch) => selected && update(selected.key, patch)}
          onDelete={() => selected && remove(selected.key)}
          onDuplicate={() => selected && addCopy(selected)}
          onPickRecipient={(key) => setActiveKey(key)}
        />
      </aside>
    </div>
  )
}

function DocumentPages({
  url,
  doc,
  showName,
  scale,
  placing,
  onPlace,
  onBackground,
  children,
}: {
  url: string
  doc: DocumentInfo
  showName: boolean
  scale: number
  placing: boolean
  onPlace: (page: number, x: number, y: number) => void
  onBackground: () => void
  children: (page: number) => React.ReactNode
}) {
  const pdf = useRemotePdf(url)
  return (
    <section className="qsc-doc" aria-label={doc.filename}>
      {showName && <h3 className="qsc-doc-name">{doc.filename}</h3>}
      {pdf.isError && <Notice tone="error">Couldn’t load {doc.filename}. Reload the page to try again.</Notice>}
      {doc.pages.map((size, i) =>
        pdf.data ? (
          <PdfPage
            key={i}
            pdf={pdf.data}
            index={i}
            size={size}
            scale={scale}
            placing={placing}
            label={`Page ${i + 1} of ${doc.pageCount}`}
            onPointerDown={(e) => {
              // Field boxes stop propagation, so this only sees presses on the page itself.
              if (e.button !== 0) return
              const r = e.currentTarget.getBoundingClientRect()
              if (placing) {
                e.preventDefault()
                onPlace(i, (e.clientX - r.left) / scale, (e.clientY - r.top) / scale)
              } else onBackground()
            }}
          >
            {children(i)}
          </PdfPage>
        ) : (
          <div key={i} className="page-block">
            <div className="page loading" style={{ width: size.width * scale, height: size.height * scale }} />
            <div className="page-label">
              Page {i + 1} of {doc.pageCount}
            </div>
          </div>
        ),
      )}
    </section>
  )
}
