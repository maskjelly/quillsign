import { ArrowRight, Lock, MousePointerClick } from 'lucide-react'
import type { FieldKind, MarkKind, SavedMark } from '../../components/pdf/types'
import { Button, Kbd } from '../../ui'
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
  onPickTool: (kind: FieldKind) => void
  onEditMark: (kind: MarkKind) => void
}

/**
 * Quick Sign tool panel (DESIGN.md §5.7, §4.7 FieldPalette): the next step, field tiles, the saved
 * marks and the privacy line. Becomes the bottom panel with 44px chips on phones (quick-sign.css).
 */
export function QuickSignSidebar({ tool, marks, fieldCount, onPickTool, onEditMark }: Props) {
  return (
    <aside className="sidebar qs-quick-panel" aria-label="Add to document">
      <section className="qs-quick-section" aria-labelledby="qs-quick-add">
        <h2 className="qs-quick-overline" id="qs-quick-add">
          Add to document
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

      <section className="qs-quick-section qs-quick-marks-section" aria-labelledby="qs-quick-marks">
        <h2 className="qs-quick-overline" id="qs-quick-marks">
          Your marks
        </h2>
        <div className="qs-quick-marks">
          {(['signature', 'initials'] as MarkKind[]).map((k) => (
            <div className="qs-quick-mark" key={k}>
              <div className="qs-quick-mark__head">
                <span className="qs-quick-mark__label">{k === 'signature' ? 'Signature' : 'Initials'}</span>
                <Button variant="link" size="sm" onClick={() => onEditMark(k)}>
                  {marks[k] ? 'Redo' : 'Create'}
                  <span className="qs-visually-hidden"> {k}</span>
                </Button>
              </div>
              <div className={marks[k] ? 'qs-quick-mark__preview' : 'qs-quick-mark__preview is-empty'}>
                {marks[k] ? <img src={marks[k]!.dataUrl} alt={`Your ${k}`} /> : <span>None yet</span>}
              </div>
            </div>
          ))}
        </div>
      </section>

      <p className="privacy qs-quick-privacy">
        <Lock size={14} strokeWidth={1.75} aria-hidden /> Your document never leaves this browser. Nothing is uploaded.
      </p>
    </aside>
  )
}

/** One obvious next step at a time, like a good checkout. */
function NextStep({ tool, fieldCount }: { tool: FieldKind | null; fieldCount: number }) {
  const placing = tool !== null
  const done = !placing && fieldCount > 0
  return (
    <p className={['sidebar-hint', 'qs-quick-next', placing && 'is-placing', done && 'is-done'].filter(Boolean).join(' ')} aria-live="polite">
      {placing ? (
        <MousePointerClick size={16} strokeWidth={1.75} aria-hidden />
      ) : done ? (
        <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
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
