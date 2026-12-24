import { Lock } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { PageView } from '../../components/pdf/PageView'
import { SignatureModal } from '../../components/pdf/SignatureModal'
import type { Field, FieldKind, MarkKind, PageSize, SavedMark } from '../../components/pdf/types'
import type { PDFDocumentProxy } from '../../lib/pdf'
import { useSession } from '../../lib/session'
import { LINE_FACTOR, textFieldWidth } from '../../lib/text'
import { BusyOverlay, Button, ConfirmDialog, Notice } from '../../ui'
import { offerDocument } from '../composer/handoff'
import { LandingSections } from '../marketing/LandingSections'
import { LandingHero } from './LandingHero'
import { QuickSignTopbar } from './QuickSignTopbar'
import { ToolIcon } from './ToolIcon'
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
type Marks = Partial<Record<MarkKind, SavedMark>>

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

const TOOLS: { kind: FieldKind; label: string; hint: string }[] = [
  { kind: 'signature', label: 'Signature', hint: 'Your full signature' },
  { kind: 'initials', label: 'Initials', hint: 'For “initial here” boxes' },
  { kind: 'text', label: 'Text', hint: 'Name, address, anything' },
  { kind: 'date', label: 'Date', hint: 'Today’s date' },
  { kind: 'check', label: 'Checkmark', hint: 'Tick a box' },
]

const today = () => new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })

export default function QuickSignPage() {
  const [doc, setDoc] = useState<Doc | null>(null)
  const [fields, setFields] = useState<Field[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [tool, setTool] = useState<FieldKind | null>(null)
  const [scale, setScale] = useState(1.4)
  const [marks, setMarks] = useState<Marks>(loadMarks)
  const [modal, setModal] = useState<{ kind: MarkKind; thenPlace: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<QuickNoticeState | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const viewerRef = useRef<HTMLDivElement>(null)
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
      setSelectedId(null)
      window.scrollTo(0, 0)
      // Fit the widest page to the available width (sidebar is beside the viewer on desktop, below it on phones).
      const phone = window.innerWidth <= 760
      const avail = (viewerRef.current?.clientWidth ?? window.innerWidth - (phone ? 0 : 270)) - (phone ? 24 : 64)
      const widest = Math.max(...pages.map((p) => p.width))
      setScale(Math.max(phone ? 0.3 : 0.6, Math.min(1.6, avail / widest)))
    } catch (err) {
      const msg = err instanceof Error && /password/i.test(err.message)
        ? 'This PDF is password-protected. Open it once in Preview/your PDF viewer, then save a copy without the password.'
        : 'Couldn’t open that PDF. It may be damaged.'
      setNotice({ tone: 'error', text: msg })
    } finally {
      setBusy(null)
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modal || confirmClose) return
      const typing = (e.target as HTMLElement).closest('input, textarea')
      if (e.key === 'Escape') {
        setTool(null)
        setSelectedId(null)
        if (typing) (typing as HTMLElement).blur()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !typing) {
        e.preventDefault()
        deleteField(selectedId)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal, confirmClose, selectedId, deleteField])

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
    setSelectedId(null)
    setTool(null)
    setNotice(null)
    setConfirmClose(false)
  }

  const chooseFile = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    heroRef.current?.querySelector<HTMLButtonElement>('button.qs-dropzone')?.click()
  }

  const signatureCount = fields.filter((f) => f.kind === 'signature').length

  return (
    <div className={doc ? 'app has-doc qs-quick' : 'app qs-quick'}>
      <QuickSignTopbar
        doc={
          doc && {
            name: doc.name,
            scale,
            canDownload: fields.length > 0 && !busy,
            downloading: busy !== null && busy.startsWith('Preparing'),
            onZoom: (d) => setScale((s) => Math.min(3, Math.max(0.3, +(s + d).toFixed(2)))),
            onClose: () => (fields.length ? setConfirmClose(true) : closeDocument()),
            onDownload: download,
          }
        }
      />

      {notice && <QuickNotice notice={notice} onDismiss={() => setNotice(null)} onSend={sendForSignature} />}

      {!doc ? (
        <>
          <LandingHero ref={heroRef} onFile={openFile} busy={!!busy} />
          <LandingSections onChooseFile={chooseFile} />
        </>
      ) : (
        <div className="workspace">
          <aside className="sidebar" aria-label="Add to document">
            <h3>Add to document</h3>
            <p className="sidebar-hint" aria-live="polite">
              {tool ? 'Now click on the page where it should go.' : 'Pick something, then click on the page.'}
            </p>
            <div className="tools">
              {TOOLS.map((t) => (
                <button
                  key={t.kind}
                  type="button"
                  aria-pressed={tool === t.kind}
                  className={tool === t.kind ? 'tool on' : 'tool'}
                  onClick={() => pickTool(t.kind)}
                >
                  <ToolIcon kind={t.kind} mark={t.kind === 'signature' || t.kind === 'initials' ? marks[t.kind] : undefined} />
                  <span className="tool-text">
                    <strong>{t.label}</strong>
                    <small>{t.hint}</small>
                  </span>
                </button>
              ))}
            </div>

            <h3 className="qs-quick-marks-title">Your marks</h3>
            <div className="qs-quick-marks">
              {(['signature', 'initials'] as MarkKind[]).map((k) => (
                <div className="mark-row" key={k}>
                  <div className="mark-preview">{marks[k] ? <img src={marks[k]!.dataUrl} alt={`Your ${k}`} /> : <em>None yet</em>}</div>
                  <Button variant="link" size="sm" onClick={() => setModal({ kind: k, thenPlace: false })}>
                    {marks[k] ? 'Redo' : 'Create'} {k}
                  </Button>
                </div>
              ))}
            </div>

            <div className="privacy">
              <Lock size={14} aria-hidden /> Your document never leaves this browser. Nothing is uploaded.
            </div>
          </aside>

          <main className="viewer" ref={viewerRef} onPointerDown={(e) => e.target === e.currentTarget && setSelectedId(null)}>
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
              />
            ))}
          </main>

          {fields.length > 0 && (
            <div className="status-pill" role="status">
              {fields.length} field{fields.length === 1 ? '' : 's'} placed
              {signatureCount === 0 && ' · no signature yet'}
            </div>
          )}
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
    <Notice tone={notice.flattened ? 'warning' : 'success'} className="qs-quick-notice" onDismiss={onDismiss} title="Signed PDF downloaded.">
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
