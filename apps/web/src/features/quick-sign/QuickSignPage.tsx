import { useCallback, useEffect, useRef, useState } from 'react'
import { openPdf, type PDFDocumentProxy } from '../../lib/pdf'
import { exportSigned } from './export'
import { LINE_FACTOR, textFieldWidth } from '../../lib/text'
import { PageView } from '../../components/pdf/PageView'
import { SignatureModal } from '../../components/pdf/SignatureModal'
import type { Field, FieldKind, MarkKind, PageSize, SavedMark } from '../../components/pdf/types'
import { LandingSections } from '../marketing/LandingSections'

interface Doc {
  name: string
  bytes: Uint8Array
  pdf: PDFDocumentProxy
  pages: PageSize[]
}

const STORE_KEY = 'quillsign.marks.v1'
type Marks = Partial<Record<MarkKind, SavedMark>>

function loadMarks(): Marks {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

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
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)
  const viewerRef = useRef<HTMLDivElement>(null)

  const openFile = useCallback(async (file: File) => {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setNotice({ tone: 'error', text: 'That isn’t a PDF. If it’s a Word or Pages file, export it as PDF first.' })
      return
    }
    setBusy('Opening document…')
    setNotice(null)
    try {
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
      // Fit the widest page to the available width.
      const avail = (viewerRef.current?.clientWidth ?? window.innerWidth - 320) - 64
      const widest = Math.max(...pages.map((p) => p.width))
      setScale(Math.max(0.6, Math.min(1.6, avail / widest)))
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
      if (modal) return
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
  }, [modal, selectedId, deleteField])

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
      const { bytes, flattened } = await exportSigned(doc.bytes, doc.pdf, fields)
      const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = doc.name.replace(/\.pdf$/i, '') + ' - signed.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setNotice(
        flattened
          ? { tone: 'info', text: 'This PDF was locked against editing, so the signed copy was rebuilt from page images. It looks the same, but text in it isn’t selectable.' }
          : { tone: 'info', text: 'Signed PDF downloaded.' },
      )
    } catch (err) {
      console.error(err)
      setNotice({ tone: 'error', text: 'Something went wrong while saving. ' + (err instanceof Error ? err.message : '') })
    } finally {
      setBusy(null)
    }
  }

  const signatureCount = fields.filter((f) => f.kind === 'signature').length

  return (
    <div className={doc ? 'app has-doc' : 'app'}>
      <header className="topbar">
        <div className="brand">
          <Logo />
          <span>Quillsign</span>
        </div>
        {doc && (
          <>
            <div className="doc-name" title={doc.name}>
              {doc.name}
            </div>
            <div className="zoom">
              <button className="icon-btn" aria-label="Zoom out" onClick={() => setScale((s) => Math.max(0.5, +(s - 0.2).toFixed(2)))}>
                −
              </button>
              <span>{Math.round(scale * 100)}%</span>
              <button className="icon-btn" aria-label="Zoom in" onClick={() => setScale((s) => Math.min(3, +(s + 0.2).toFixed(2)))}>
                +
              </button>
            </div>
            <button
              className="btn ghost"
              onClick={() => {
                if (fields.length && !confirm('Close this document? Your placed fields will be lost.')) return
                setDoc(null)
                setFields([])
                setNotice(null)
              }}
            >
              Close
            </button>
            <button className="btn primary" disabled={!fields.length || !!busy} onClick={download}>
              Download signed PDF
            </button>
          </>
        )}
      </header>

      {notice && (
        <div className={`notice ${notice.tone}`} role="status">
          <span>{notice.text}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ✕
          </button>
        </div>
      )}

      {!doc ? (
        <>
          <Landing onFile={openFile} busy={!!busy} />
          <LandingSections />
        </>
      ) : (
        <div className="workspace">
          <aside className="sidebar">
            <h3>Add to document</h3>
            <p className="sidebar-hint">{tool ? 'Now click on the page where it should go.' : 'Pick something, then click on the page.'}</p>
            <div className="tools">
              {TOOLS.map((t) => (
                <button key={t.kind} className={tool === t.kind ? 'tool on' : 'tool'} onClick={() => pickTool(t.kind)}>
                  <ToolIcon kind={t.kind} mark={t.kind === 'signature' || t.kind === 'initials' ? marks[t.kind] : undefined} />
                  <span className="tool-text">
                    <strong>{t.label}</strong>
                    <small>{t.hint}</small>
                  </span>
                </button>
              ))}
            </div>

            <h3>Your marks</h3>
            {(['signature', 'initials'] as MarkKind[]).map((k) => (
              <div className="mark-row" key={k}>
                <div className="mark-preview">{marks[k] ? <img src={marks[k]!.dataUrl} alt={k} /> : <em>None yet</em>}</div>
                <button className="link-btn" onClick={() => setModal({ kind: k, thenPlace: false })}>
                  {marks[k] ? 'Redo' : 'Create'} {k}
                </button>
              </div>
            ))}

            <div className="privacy">
              <LockIcon /> Your document never leaves this browser. Nothing is uploaded.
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
            <div className="status-pill">
              {fields.length} field{fields.length === 1 ? '' : 's'} placed
              {signatureCount === 0 && ' · no signature yet'}
            </div>
          )}
        </div>
      )}

      {busy && doc && <div className="busy">{busy}</div>}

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

function Landing({ onFile, busy }: { onFile: (f: File) => void; busy: boolean }) {
  const [over, setOver] = useState(false)
  return (
    <main className="landing">
      <h1>
        Sign any PDF. <em>Properly.</em>
      </h1>
      <p className="lede">
        No printing, no scanning, no pasting screenshots into Word. Drop in a document, add your signature, download it signed.
      </p>
      <label
        className={over ? 'dropzone over' : 'dropzone'}
        onDragEnter={() => setOver(true)}
        onDragLeave={() => setOver(false)}
        onDrop={() => setOver(false)}
      >
        <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        <DocIcon />
        <strong>{busy ? 'Opening…' : 'Drop a PDF here'}</strong>
        <span>or click to choose a file</span>
      </label>
      <ol className="steps">
        <li>
          <b>1</b> Open the PDF you were sent
        </li>
        <li>
          <b>2</b> Draw, type, or photograph your signature
        </li>
        <li>
          <b>3</b> Click where it goes, then download
        </li>
      </ol>
      <p className="privacy center">
        <LockIcon /> Everything happens in your browser. Your document is never uploaded.
      </p>
    </main>
  )
}

function ToolIcon({ kind, mark }: { kind: FieldKind; mark?: SavedMark }) {
  if (mark) return <span className="tool-icon has-mark"><img src={mark.dataUrl} alt="" /></span>
  const paths: Record<FieldKind, React.ReactNode> = {
    signature: <path d="M3 17c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4" />,
    initials: <path d="M5 18V6l5 12 5-12v12" />,
    text: <path d="M5 6h14M12 6v13" />,
    date: (
      <>
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M4 10h16M9 3v4M15 3v4" />
      </>
    ),
    check: <path d="M5 12.5l4.5 4.5L19 7" />,
  }
  return (
    <span className="tool-icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {paths[kind]}
      </svg>
    </span>
  )
}

const Logo = () => (
  <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
    <rect width="32" height="32" rx="8" fill="var(--ink)" />
    <path d="M7 21c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const LockIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 018 0v4" />
  </svg>
)

const DocIcon = () => (
  <svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 4h16l10 10v28a2 2 0 01-2 2H12a2 2 0 01-2-2V6a2 2 0 012-2z" />
    <path d="M28 4v10h10" />
    <path d="M16 34c2-1 3-6 5-6s0 6 2 6 2-3 3.5-3 .5 2.5 2 2.5" />
  </svg>
)
