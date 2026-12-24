import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { PageView } from '../../components/pdf/PageView'
import { SignatureModal, type SignatureEntry } from '../../components/pdf/SignatureModal'
import type { Field, FieldKind, MarkKind, PageSize, SavedMark } from '../../components/pdf/types'
import type { PDFDocumentProxy } from '../../lib/pdf'
import { useSession } from '../../lib/session'
import { LINE_FACTOR, textFieldWidth } from '../../lib/text'
import { BusyOverlay, Button, ConfirmDialog, Notice } from '../../ui'
import { offerDocument } from '../composer/handoff'
import { LandingSections } from '../marketing/LandingSections'
import { LandingHero } from './LandingHero'
import { MAX_ZOOM, MIN_ZOOM, QuickSignDock } from './QuickSignDock'
import { QuickSignSidebar, TOOLS, type Marks } from './QuickSignSidebar'
import { QuickSignTopbar } from './QuickSignTopbar'
import { WorkspaceSkeleton } from './WorkspaceSkeleton'
import './quick-sign.css'

// Quick Sign (DESIGN.md §5.7, decision product:quick-sign): sign a PDF in the browser. Client-only:
// this folder never imports lib/api and no request ever carries the document or its name.

interface Doc {
  name: string
  bytes: Uint8Array
  pdf: PDFDocumentProxy
  pages: PageSize[]
}

type QuickNoticeState =
  | { tone: 'error'; text: string }
  /** After a download: offers to send the signed copy for others to sign (never before, never a modal). */
  | { tone: 'downloaded'; flattened: boolean; signed: { filename: string; bytes: Uint8Array } }

const STORE_KEY = 'quillsign.marks.v1'

function loadMarks(): Marks {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

// pdf.js and the PDF writer are only needed once a document is open: load them on demand so the
// landing page stays light, and warm the viewer up while the visitor reads.
const loadPdfJs = () => import('../../lib/pdf')
const loadExport = () => import('./export')

/** Zoom that fits the widest page into the viewer (sidebar beside it on desktop, below it on phones). */
function fitScale(pages: PageSize[], viewer: HTMLElement | null) {
  const phone = window.innerWidth <= 760
  const avail = (viewer?.clientWidth ?? window.innerWidth - (phone ? 0 : 272)) - (phone ? 24 : 64)
  const widest = Math.max(...pages.map((p) => p.width))
  return Math.max(phone ? 0.3 : 0.6, Math.min(1.6, avail / widest))
}

const today = () => new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })

export default function QuickSignPage() {
  const [doc, setDoc] = useState<Doc | null>(null)
  const [fields, setFields] = useState<Field[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [tool, setTool] = useState<FieldKind | null>(null)
  const [scale, setScale] = useState(1.4)
  const [marks, setMarks] = useState<Marks>(loadMarks)
  const [modal, setModal] = useState<{ kind: MarkKind; thenPlace: boolean; entry?: SignatureEntry } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<QuickNoticeState | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  /** Name of the file pdf.js is opening (skeleton workspace), null otherwise. */
  const [opening, setOpening] = useState<string | null>(null)
  const [justDownloaded, setJustDownloaded] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [currentPage, setCurrentPage] = useState(0)
  const viewerRef = useRef<HTMLDivElement>(null)
  const history = useFieldHistory(fields, setFields)
  const heroRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { session } = useSession()

  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1500))
    idle(() => void loadPdfJs().catch(() => {}))
  }, [])

  const openFile = useCallback(async (file: File) => {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setNotice({ tone: 'error', text: 'That isn’t a PDF. If it’s a Word or Pages file, export it as PDF first.' })
      return
    }
    setBusy('Opening document…')
    setOpening(file.name)
    setNotice(null)
    try {
      const { openPdf } = await loadPdfJs()
      const bytes = new Uint8Array(await file.arrayBuffer())
      const pdf = await openPdf(bytes)
      const pages: PageSize[] = []
      for (let i = 1; i <= pdf.numPages; i++) {
        const vp = (await pdf.getPage(i)).getViewport({ scale: 1 })
        pages.push({ width: vp.width, height: vp.height })
      }
      setDoc({ name: file.name, bytes, pdf, pages })
      setFields([])
      history.reset()
      setSelectedId(null)
      setCurrentPage(0)
      window.scrollTo(0, 0)
      setScale(fitScale(pages, viewerRef.current))
    } catch (err) {
      const msg = err instanceof Error && /password/i.test(err.message)
        ? 'This PDF is password-protected. Open it once in Preview/your PDF viewer, then save a copy without the password.'
        : 'Couldn’t open that PDF. It may be damaged.'
      setNotice({ tone: 'error', text: msg })
    } finally {
      setBusy(null)
      setOpening(null)
    }
  }, [])

  // Drop a PDF anywhere on the window.
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const file = e.dataTransfer?.files?.[0]
      if (file) openFile(file)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [openFile])

  const deleteField = useCallback((id: string) => {
    setFields((fs) => fs.filter((f) => f.id !== id))
    setSelectedId((s) => (s === id ? null : s))
  }, [])


  const duplicateField = (id: string) => {
    const src = fields.find((f) => f.id === id)
    if (!src || !doc) return
    const size = doc.pages[src.page]!
    const copy: Field = {
      ...src,
      id: crypto.randomUUID(),
      x: Math.min(size.width - src.w, src.x + 12),
      y: Math.min(size.height - src.h, src.y + 12),
    }
    setFields((fs) => [...fs, copy])
    setSelectedId(copy.id)
  }

  const clearMark = (kind: MarkKind) => {
    setMarks((m) => {
      const next = { ...m }
      delete next[kind]
      return next
    })
    const stored = loadMarks()
    delete stored[kind]
    localStorage.setItem(STORE_KEY, JSON.stringify(stored))
  }

  const goToPage = (index: number) => {
    const el = viewerRef.current?.querySelector<HTMLElement>(`[data-page-index="${index}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setCurrentPage(index)
  }

  // The page nearest the top of the well is the current one (pill and thumbnails).
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || !doc) return
    const onScroll = () => {
      const top = viewer.getBoundingClientRect().top + viewer.clientHeight / 3
      const blocks = viewer.querySelectorAll<HTMLElement>('[data-page-index]')
      let idx = 0
      blocks.forEach((b, i) => {
        if (b.getBoundingClientRect().top <= top) idx = i
      })
      setCurrentPage(idx)
    }
    viewer.addEventListener('scroll', onScroll, { passive: true })
    return () => viewer.removeEventListener('scroll', onScroll)
  }, [doc])

  const pickTool = (kind: FieldKind) => {
    if ((kind === 'signature' || kind === 'initials') && !marks[kind]) {
      setModal({ kind, thenPlace: true })
      return
    }
    setTool((t) => (t === kind ? null : kind))
    setSelectedId(null)
  }

  const place = (page: number, cx: number, cy: number) => {
    if (!doc || !tool) return
    const size = doc.pages[page]!
    let w: number, h: number
    const f: Partial<Field> = {}
    if (tool === 'signature' || tool === 'initials') {
      const mark = marks[tool]!
      h = tool === 'signature' ? 42 : 30
      w = h * mark.aspect
      const maxW = tool === 'signature' ? 200 : 90
      if (w > maxW) {
        w = maxW
        h = w / mark.aspect
      }
      f.image = mark.dataUrl
    } else if (tool === 'check') {
      w = h = 16
    } else {
      const fontSize = 11
      f.fontSize = fontSize
      f.text = tool === 'date' ? today() : ''
      h = fontSize * LINE_FACTOR
      w = textFieldWidth(f.text, fontSize)
    }
    // Text goes where you click (like a cursor); other marks are centred on the click.
    const isText = tool === 'text' || tool === 'date'
    const x = isText ? cx - 2 : cx - w / 2
    const y = cy - h / 2
    const field: Field = {
      id: crypto.randomUUID(),
      kind: tool,
      page,
      w,
      h,
      x: Math.max(0, Math.min(size.width - w, x)),
      y: Math.max(0, Math.min(size.height - h, y)),
      ...f,
    }
    setFields((fs) => [...fs, field])
    setSelectedId(field.id)
    setFocusId(field.id)
    setTool(null)
  }

  const saveMark = (kind: MarkKind, mark: SavedMark, remember: boolean) => {
    const next = { ...marks, [kind]: mark }
    setMarks(next)
    const stored = loadMarks()
    if (remember) stored[kind] = mark
    else delete stored[kind]
    localStorage.setItem(STORE_KEY, JSON.stringify(stored))
    // Update already-placed marks of this kind to the new look.
    setFields((fs) => fs.map((f) => (f.kind === kind ? { ...f, image: mark.dataUrl, w: f.h * mark.aspect } : f)))
  }

  const download = async () => {
    if (!doc) return
    setBusy('Preparing your signed PDF…')
    setNotice(null)
    try {
      const { exportSigned } = await loadExport()
      const { bytes, flattened } = await exportSigned(doc.bytes, doc.pdf, fields)
      const filename = doc.name.replace(/\.pdf$/i, '') + ' - signed.pdf'
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setNotice({ tone: 'downloaded', flattened, signed: { filename, bytes } })
      setJustDownloaded(true)
    } catch (err) {
      console.error(err)
      setNotice({ tone: 'error', text: 'Something went wrong while saving. ' + (err instanceof Error ? err.message : '') })
    } finally {
      setBusy(null)
    }
  }

  // "Send for signature" after a download: the signed copy goes to the composer in memory. Nothing is
  // uploaded here; the composer asks before uploading, after sign-in if needed.
  const sendForSignature = (signed: { filename: string; bytes: Uint8Array }) => {
    offerDocument(signed)
    navigate(session ? '/envelopes/new' : '/login?next=%2Fenvelopes%2Fnew')
  }

  const closeDocument = () => {
    setDoc(null)
    setFields([])
    history.reset()
    setSelectedId(null)
    setTool(null)
    setNotice(null)
    setConfirmClose(false)
    setShowKeys(false)
  }

  const chooseFile = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    heroRef.current?.querySelector<HTMLButtonElement>('button.qs-dropzone')?.click()
  }

  const zoomBy = (d: number) => setScale((s) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, +(s + d).toFixed(2))))
  const fit = () => doc && setScale(fitScale(doc.pages, viewerRef.current))
  const canDownload = fields.length > 0 && !busy

  // Keyboard (DESIGN.md §1.4 principle 11, §5.7): 1–5 pick a field, Esc cancels/deselects, Delete
  // removes, +/−/0 zoom, ⌘/Ctrl+S downloads, ? toggles the shortcut sheet. Arrow nudging lives in FieldBox.
  const onKey = (e: KeyboardEvent) => {
    if (modal || confirmClose || !doc) return
    const target = e.target as HTMLElement
    const typing = target.closest('input, textarea, [contenteditable="true"]')
    if (e.key === 'Escape') {
      setTool(null)
      setSelectedId(null)
      setShowKeys(false)
      if (typing) (typing as HTMLElement).blur()
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (canDownload) void download()
      return
    }
    if (!typing && (e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      e.preventDefault()
      if (e.key.toLowerCase() === 'y' || e.shiftKey) history.redo()
      else history.undo()
      return
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
      e.preventDefault()
      deleteField(selectedId)
    } else if (/^[1-5]$/.test(e.key)) {
      pickTool(TOOLS[Number(e.key) - 1]!.kind)
    } else if (e.key === '+' || e.key === '=') zoomBy(0.2)
    else if (e.key === '-' || e.key === '_') zoomBy(-0.2)
    else if (e.key === '0') fit()
    else if (e.key === '?') setShowKeys((v) => !v)
  }
  const keyRef = useRef(onKey)
  keyRef.current = onKey
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  useEffect(() => {
    if (!justDownloaded) return
    const t = window.setTimeout(() => setJustDownloaded(false), 2400)
    return () => window.clearTimeout(t)
  }, [justDownloaded])

  const signatureCount = fields.filter((f) => f.kind === 'signature').length

  const workspaceOpen = doc !== null || opening !== null

  return (
    <div className={workspaceOpen ? 'app has-doc qs-quick' : 'app qs-quick'}>
      <QuickSignTopbar
        doc={
          doc
            ? {
                name: doc.name,
                pageCount: doc.pages.length,
                canDownload,
                downloading: busy !== null && busy.startsWith('Preparing'),
                downloaded: justDownloaded,
                onClose: () => (fields.length ? setConfirmClose(true) : closeDocument()),
                onDownload: download,
                canUndo: history.canUndo,
                canRedo: history.canRedo,
                onUndo: history.undo,
                onRedo: history.redo,
              }
            : opening !== null
              ? { name: opening, pageCount: null, canDownload: false, downloading: false, downloaded: false, onClose: () => {}, onDownload: () => {} }
              : null
        }
      />

      {notice && !workspaceOpen && <QuickNotice notice={notice} onDismiss={() => setNotice(null)} onSend={sendForSignature} />}

      {!workspaceOpen ? (
        <>
          <LandingHero ref={heroRef} onFile={openFile} busy={!!busy} />
          <LandingSections onChooseFile={chooseFile} />
        </>
      ) : !doc ? (
        <WorkspaceSkeleton />
      ) : (
        <div className="workspace">
          <QuickSignSidebar
            tool={tool}
            marks={marks}
            fieldCount={fields.length}
            pdf={doc.pdf}
            pages={doc.pages}
            currentPage={currentPage}
            onPickTool={pickTool}
            onEditMark={(kind, entry) => setModal({ kind, thenPlace: false, entry })}
            onClearMark={clearMark}
            onGoToPage={goToPage}
          />

          <div className="qs-quick-stage">
            {notice && <QuickNotice notice={notice} onDismiss={() => setNotice(null)} onSend={sendForSignature} />}

            <main className="viewer qs-quick-viewer" ref={viewerRef} onPointerDown={(e) => e.target === e.currentTarget && setSelectedId(null)}>
              {doc.pages.map((size, i) => (
                <PageView
                  key={i}
                  pdf={doc.pdf}
                  index={i}
                  size={size}
                  scale={scale}
                  fields={fields.filter((f) => f.page === i)}
                  tool={tool}
                  selectedId={selectedId}
                  focusId={focusId}
                  onPlace={place}
                  onSelect={setSelectedId}
                  onChange={(id, patch) => setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)))}
                  onDelete={deleteField}
                  onDuplicate={duplicateField}
                  onEdit={(f) => (f.kind === 'signature' || f.kind === 'initials') && setModal({ kind: f.kind, thenPlace: false })}
                />
              ))}
            </main>

            <QuickSignDock
              scale={scale}
              fieldCount={fields.length}
              signatureCount={signatureCount}
              showKeys={showKeys}
              page={currentPage}
              pageCount={doc.pages.length}
              onGoToPage={goToPage}
              onZoom={zoomBy}
              onFit={fit}
              onToggleKeys={setShowKeys}
            />
          </div>
        </div>
      )}

      {busy && doc && <BusyOverlay message={busy} />}

      <ConfirmDialog
        open={confirmClose}
        title="Close this document?"
        body={`The ${fields.length === 1 ? 'field' : `${fields.length} fields`} you placed will be lost. This can’t be undone.`}
        confirmLabel="Close document"
        onConfirm={closeDocument}
        onCancel={() => setConfirmClose(false)}
      />

      {modal && (
        <SignatureModal
          kind={modal.kind}
          initialTab={modal.entry && modal.entry !== 'phone' ? modal.entry : undefined}
          initialPhone={modal.entry === 'phone'}
          onCancel={() => setModal(null)}
          onDone={(mark, remember) => {
            saveMark(modal.kind, mark, remember)
            if (modal.thenPlace) setTool(modal.kind)
            setModal(null)
          }}
        />
      )}
    </div>
  )
}

function QuickNotice({
  notice,
  onDismiss,
  onSend,
}: {
  notice: QuickNoticeState
  onDismiss: () => void
  onSend: (signed: { filename: string; bytes: Uint8Array }) => void
}) {
  if (notice.tone === 'error')
    return (
      <Notice tone="error" className="qs-quick-notice" onDismiss={onDismiss}>
        {notice.text}
      </Notice>
    )
  return (
    <Notice
      tone={notice.flattened ? 'warning' : 'success'}
      className="qs-quick-notice"
      onDismiss={onDismiss}
      title="Signed PDF downloaded."
    >
      <p className="qs-quick-notice-file" title={notice.signed.filename}>
        {notice.signed.filename}
      </p>
      {notice.flattened && (
        <p className="qs-quick-notice-text">
          This PDF was locked against editing, so the signed copy was rebuilt from page images. It looks the same, but its
          text isn’t selectable.
        </p>
      )}
      <Button variant="link" size="sm" onClick={() => onSend(notice.signed)}>
        Need someone else to sign too? Send it for signature
      </Button>
    </Notice>
  )
}

/**
 * Undo/redo over the placed fields. Bursts of changes (a drag, typing) less than 500ms apart count as
 * one step, so undo returns to where a field was before the gesture.
 */
function useFieldHistory(fields: Field[], setFields: (f: Field[]) => void) {
  const past = useRef<Field[][]>([])
  const future = useRef<Field[][]>([])
  const prev = useRef(fields)
  const lastChange = useRef(0)
  const restoring = useRef(false)
  const [, bump] = useState(0)

  useEffect(() => {
    if (prev.current === fields) return
    if (restoring.current) {
      restoring.current = false
    } else {
      const now = Date.now()
      if (now - lastChange.current > 500) past.current.push(prev.current)
      lastChange.current = now
      future.current = []
    }
    prev.current = fields
    bump((n) => n + 1)
  }, [fields])

  const step = (from: React.RefObject<Field[][]>, to: React.RefObject<Field[][]>) => {
    const target = from.current.pop()
    if (!target) return
    to.current.push(prev.current)
    restoring.current = true
    lastChange.current = 0
    setFields(target)
  }

  return {
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    undo: () => step(past, future),
    redo: () => step(future, past),
    reset: () => {
      past.current = []
      future.current = []
      lastChange.current = 0
      // The fields being cleared alongside this reset are not an undoable step.
      restoring.current = true
    },
  }
}
