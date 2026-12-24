import { ArrowRight, Lock, MousePointerClick, QrCode } from 'lucide-react'
import type { SignatureEntry } from '../../components/pdf/SignatureModal'
import type { FieldKind, MarkKind, PageSize, SavedMark } from '../../components/pdf/types'
import { usePdfPageCanvas } from '../../components/pdf/usePdfPageCanvas'
import type { PDFDocumentProxy } from '../../lib/pdf'
import { Kbd } from '../../ui'
import { ToolIcon } from './ToolIcon'

export const TOOLS: { kind: FieldKind; label: string; hint: string }[] = [
  { kind: 'signature', label: 'Signature', hint: 'Your full signature' },
  { kind: 'initials', label: 'Initials', hint: 'For “initial here” boxes' },
  { kind: 'text', label: 'Text', hint: 'Name, address, anything' },
  { kind: 'date', label: 'Date', hint: 'Today’s date' },
  { kind: 'check', label: 'Checkmark', hint: 'Tick a box' },
]

export type Marks = Partial<Record<MarkKind, SavedMark>>

interface Props {
  tool: FieldKind | null
  marks: Marks
  fieldCount: number
  pdf: PDFDocumentProxy
  pages: PageSize[]
  currentPage: number
  onPickTool: (kind: FieldKind) => void
  onEditMark: (kind: MarkKind, entry?: SignatureEntry) => void
  onClearMark: (kind: MarkKind) => void
  onGoToPage: (index: number) => void
}

const ENTRIES: { value: SignatureEntry; label: string }[] = [
  { value: 'draw', label: 'Draw' },
  { value: 'type', label: 'Type' },
  { value: 'phone', label: 'Phone' },
]

/**
 * Quick Sign tool panel (design v3 D): your signature card, the field list with keyboard hints and the
 * page thumbnails. Becomes the bottom panel with a row of tool chips on phones (quick-sign.css).
 */
export function QuickSignSidebar({
  tool, marks, fieldCount, pdf, pages, currentPage, onPickTool, onEditMark, onClearMark, onGoToPage,
}: Props) {
  const sig = marks.signature
  const ini = marks.initials
  return (
    <aside className="sidebar qs-quick-panel" aria-label="Add to document">
      <section className="qs-quick-section qs-quick-sig-section" aria-labelledby="qs-quick-marks">
        <h2 className="qs-quick-overline" id="qs-quick-marks">
          Your signature
        </h2>
        <div className="qs-quick-sigcard">
          <div className="qs-quick-seg" role="group" aria-label="Create your signature">
            {ENTRIES.map((e, i) => (
              <button
                key={e.value}
                type="button"
                className={i === 0 ? 'is-on' : undefined}
                onClick={() => onEditMark('signature', e.value)}
              >
                {e.label}
              </button>
            ))}
          </div>
          <button type="button" className={sig ? 'qs-quick-pad' : 'qs-quick-pad is-empty'} onClick={() => onEditMark('signature')}>
            {sig ? <img src={sig.dataUrl} alt="Your signature" /> : <span>Click to sign</span>}
            <span className="qs-visually-hidden">{sig ? 'Redo signature' : 'Create signature'}</span>
          </button>
          <div className="qs-quick-sigfoot">
            <button type="button" className="qs-quick-textbtn" disabled={!sig} onClick={() => onClearMark('signature')}>
              Clear
            </button>
            <button type="button" className="qs-quick-textbtn" onClick={() => onEditMark('signature', 'phone')}>
              <QrCode size={14} strokeWidth={1.5} aria-hidden />
              Use my phone
            </button>
          </div>
          <div className="qs-quick-initials">
            <span className="qs-quick-initials__label">Initials</span>
            <span className="qs-quick-initials__preview">
              {ini ? <img src={ini.dataUrl} alt="Your initials" /> : <span>None yet</span>}
            </span>
            <button type="button" className="qs-quick-textbtn is-strong" onClick={() => onEditMark('initials')}>
              {ini ? 'Redo' : 'Create'}
              <span className="qs-visually-hidden"> initials</span>
            </button>
          </div>
        </div>
      </section>

      <section className="qs-quick-section" aria-labelledby="qs-quick-add">
        <h2 className="qs-quick-overline" id="qs-quick-add">
          Add to page
        </h2>
        <NextStep tool={tool} fieldCount={fieldCount} />
        <div className="tools qs-quick-tools">
          {TOOLS.map((t, i) => {
            const mark = t.kind === 'signature' || t.kind === 'initials' ? marks[t.kind] : undefined
            return (
              <button
                key={t.kind}
                type="button"
                aria-pressed={tool === t.kind}
                aria-keyshortcuts={String(i + 1)}
                className={['tool', 'qs-quick-tool', `is-${t.kind}`, tool === t.kind && 'on'].filter(Boolean).join(' ')}
                onClick={() => onPickTool(t.kind)}
              >
                <ToolIcon kind={t.kind} mark={mark} />
                <span className="tool-text">
                  <strong>{t.label}</strong>
                  <small className="qs-visually-hidden">{t.hint}</small>
                </span>
                <span className="qs-quick-tool__key" aria-hidden>
                  {i + 1}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {pages.length > 0 && (
        <section className="qs-quick-section qs-quick-pages-section" aria-labelledby="qs-quick-pages">
          <h2 className="qs-quick-overline" id="qs-quick-pages">
            Pages
          </h2>
          <div className="qs-quick-thumbs">
            {pages.map((size, i) => (
              <PageThumb key={i} pdf={pdf} index={i} size={size} current={i === currentPage} onClick={() => onGoToPage(i)} />
            ))}
          </div>
        </section>
      )}

      <p className="privacy qs-quick-privacy">
        <Lock size={14} strokeWidth={1.5} aria-hidden /> Your document never leaves this browser. Nothing is uploaded.
      </p>
    </aside>
  )
}

const THUMB_W = 72

function PageThumb({ pdf, index, size, current, onClick }: { pdf: PDFDocumentProxy; index: number; size: PageSize; current: boolean; onClick: () => void }) {
  const scale = THUMB_W / size.width
  const { canvasRef, wrapRef } = usePdfPageCanvas(pdf, index, scale)
  return (
    <button type="button" className={current ? 'qs-quick-thumb is-on' : 'qs-quick-thumb'} aria-current={current ? 'page' : undefined} onClick={onClick}>
      <span ref={wrapRef} className="qs-quick-thumb__page qs-on-page" style={{ width: THUMB_W, height: size.height * scale }}>
        <canvas ref={canvasRef} aria-hidden />
      </span>
      <small>
        <span className="qs-visually-hidden">Page </span>
        {index + 1}
      </small>
    </button>
  )
}

/** One obvious next step at a time, like a good checkout. */
function NextStep({ tool, fieldCount }: { tool: FieldKind | null; fieldCount: number }) {
  const placing = tool !== null
  const done = !placing && fieldCount > 0
  return (
    <p className={['sidebar-hint', 'qs-quick-next', placing && 'is-placing', done && 'is-done'].filter(Boolean).join(' ')} aria-live="polite">
      {placing ? (
        <MousePointerClick size={16} strokeWidth={1.5} aria-hidden />
      ) : done ? (
        <ArrowRight size={16} strokeWidth={1.5} aria-hidden />
      ) : null}
      <span>
        {placing
          ? 'Now click on the page where it should go.'
          : done
            ? 'Add anything else, then download your signed PDF.'
            : 'Pick something, then click on the page.'}
        {placing && (
          <span className="qs-quick-next__aside">
            {' '}
            <Kbd>Esc</Kbd> to cancel
          </span>
        )}
      </span>
    </p>
  )
}
