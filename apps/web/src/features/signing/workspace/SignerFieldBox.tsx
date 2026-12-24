import type { SignerField } from '@quillsign/core'
import { Check, PenLine, X } from 'lucide-react'
import type { CSSProperties } from 'react'
import { TEXT_FONT, TEXT_PAD } from '../../../lib/text'
import {
  fieldName, isAutoFilled, isComplete, isMarkKind, isPrefilled, isRequiredStep, KIND_LABEL, tagText, valueOf, type SigningDraft,
} from '../model'

interface Props {
  field: SignerField
  scale: number
  /** Width of the page in points: tags of fields on the right half open leftwards so they stay on screen. */
  pageWidth: number
  draft: SigningDraft
  current: boolean
  /** Bumped every time navigation arrives at this field, to replay the one-off pulse. */
  arrival: number
  /** Phones: text is typed in a bottom sheet instead of the tiny on-page box. */
  sheetInput: boolean
  onActivate: (f: SignerField) => void
  onFocusField: (f: SignerField) => void
  onText: (f: SignerField, value: string) => void
  onClear: (f: SignerField) => void
  /** Enter in a text field: move on to the next field (checkout-style). */
  onEnter: (f: SignerField) => void
  /** Shown as the tooltip of values the sender filled in before sending. */
  senderName: string
}

const CHECK_PATH = 'M17 52 L39 73 L81 23'

/**
 * One field on a page in signer mode (DESIGN.md §4.7 FieldBox `signer`): own fields tinted in the accent ("you") and
 * focusable in reading order; the current field gets a 2px accent outline and an arrow-less label tag; completed
 * fields a green tick; other people's fields at 40% and unfocusable; auto-filled values dimmed; values the sender
 * prefilled shown pre-entered (task #131) and editable.
 */
export function SignerFieldBox({
  field: f, scale, pageWidth, draft, current, arrival, sheetInput, onActivate, onFocusField, onText, onClear, onEnter, senderName,
}: Props) {
  const box: CSSProperties = { left: f.x * scale, top: f.y * scale, width: f.w * scale, height: f.h * scale }
  const fontPx = (f.fontSize ?? 11) * scale
  const textStyle: CSSProperties = { fontSize: fontPx, paddingLeft: TEXT_PAD * scale, fontFamily: TEXT_FONT, lineHeight: `${f.h * scale}px` }

  if (!f.mine) {
    // Someone else's field: show what they've completed, else a faded placeholder. Never focusable.
    return (
      <div className="qs-sg-f qs-sg-f-other" style={box} title={`For ${f.recipientName}`} aria-hidden>
        {f.imageDataUrl ? (
          <img src={f.imageDataUrl} alt="" draggable={false} />
        ) : f.value && f.kind === 'checkbox' ? (
          f.value === 'true' && <CheckSvg />
        ) : f.value ? (
          <span className="qs-sg-f-text" style={textStyle}>{f.value}</span>
        ) : (
          <span className="qs-sg-f-other-label" style={{ fontSize: Math.min(11, f.h * scale * 0.62) }}>
            {f.h * scale >= 9 ? KIND_LABEL[f.kind] : null}
          </span>
        )}
      </div>
    )
  }

  if (isAutoFilled(f) && f.kind !== 'name') {
    // Email and date signed: filled in by Quillsign.
    return (
      <div className="qs-sg-f qs-sg-f-auto" style={box} title="Auto-filled">
        <span className="qs-sg-f-text" style={textStyle}>{f.prefill ?? ''}</span>
      </div>
    )
  }

  const complete = isComplete(f, draft)
  const required = isRequiredStep(f)
  const value = valueOf(f, draft)
  const auto = isAutoFilled(f) && draft.values[f.id] === undefined
  const prefilled = isPrefilled(f) && draft.values[f.id] === undefined
  const cls = [
    'qs-sg-f', 'qs-sg-f-mine', `qs-sg-f--${f.kind}`,
    current && 'is-current', complete && 'is-complete', auto && 'is-auto', prefilled && 'is-prefilled', required && !complete && 'is-required',
  ].filter(Boolean).join(' ')
  const hint = auto ? 'Auto-filled. You can change it.' : prefilled ? `Filled in by ${senderName}. You can change it.` : undefined
  const label = `${fieldName(f)}${required ? ', required' : ', optional'}${complete ? ', completed' : ''}`
  const pulseKey = current ? arrival : 0

  let control
  if (isMarkKind(f.kind)) {
    const mark = draft.applied[f.id] ? draft.marks[f.kind] : undefined
    control = (
      <button type="button" className="qs-sg-f-control" data-field-id={f.id} aria-label={label}
        onFocus={() => onFocusField(f)} onClick={() => onActivate(f)}>
        {mark ? <img src={mark.dataUrl} alt="" draggable={false} /> : (
          <span className="qs-sg-f-placeholder">
            {f.h * scale >= 22 && <PenLine size={Math.min(14, f.h * scale * 0.4)} aria-hidden />}
            {f.kind === 'signature' ? 'Sign' : 'Initial'}
          </span>
        )}
      </button>
    )
  } else if (f.kind === 'checkbox') {
    control = (
      <button type="button" role="checkbox" aria-checked={value === 'true'} className="qs-sg-f-control" data-field-id={f.id}
        aria-label={fieldName(f) + (required ? ', required' : ', optional')} title={hint}
        onFocus={() => onFocusField(f)} onClick={() => onActivate(f)}>
        {value === 'true' && <CheckSvg />}
      </button>
    )
  } else if (sheetInput) {
    control = (
      <button type="button" className="qs-sg-f-control" data-field-id={f.id} aria-label={`${label}${value ? `: ${value}` : ''}`}
        title={hint} onFocus={() => onFocusField(f)} onClick={() => onActivate(f)}>
        <span className="qs-sg-f-text" style={textStyle}>{value}</span>
      </button>
    )
  } else {
    control = (
      <input className="qs-sg-f-control qs-sg-f-input" data-field-id={f.id} aria-label={label} value={value}
        maxLength={1000} spellCheck={false} autoComplete={f.kind === 'name' ? 'name' : 'off'} style={textStyle}
        title={hint} enterKeyHint="next"
        onFocus={() => onFocusField(f)} onChange={(e) => onText(f, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            onEnter(f)
          }
        }} />
    )
  }

  const tagBelow = f.y * scale < 34
  const clearable = current && complete && f.kind !== 'checkbox' && !auto
  return (
    <div className={cls} style={box}>
      <span key={pulseKey} className={current ? 'qs-sg-f-ring pulse' : 'qs-sg-f-ring'} aria-hidden />
      {control}
      {complete && !current && !auto && f.kind !== 'checkbox' && (
        <span className="qs-sg-f-done" aria-hidden>
          <Check size={10} strokeWidth={3} />
        </span>
      )}
      {current && (
        <span className={`qs-sg-f-tag${tagBelow ? ' below' : ''}${f.x + f.w / 2 > pageWidth / 2 ? ' end' : ''}`}>
          <span aria-hidden>{tagText(f, draft)}</span>
          {clearable && (
            <button type="button" className="qs-sg-f-clear" onClick={() => onClear(f)} aria-label={`Clear ${fieldName(f)}`}>
              <X size={12} strokeWidth={2.2} aria-hidden />
            </button>
          )}
        </span>
      )}
    </div>
  )
}

function CheckSvg() {
  return (
    <svg viewBox="0 0 96 96" className="qs-sg-f-check" aria-hidden>
      <path d={CHECK_PATH} fill="none" stroke="currentColor" strokeWidth="12.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
