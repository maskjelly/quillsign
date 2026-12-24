import type { Field } from '@quillsign/core'
import { TEXT_FONT, TEXT_PAD } from '../../lib/text'
import './fields.css'

/**
 * A field after its recipient signed, drawn like the stamped PDF: signature image, text value or the
 * vector checkmark (MVP geometry). Read-only; render inside .qs-on-page.
 */
export function FilledField({ field: f, scale, imageDataUrl }: { field: Field; scale: number; imageDataUrl?: string }) {
  const style = { left: f.x * scale, top: f.y * scale, width: f.w * scale, height: f.h * scale }
  if (f.kind === 'signature' || f.kind === 'initials') {
    return (
      <div className="qs-ffield" style={style}>
        {imageDataUrl && <img src={imageDataUrl} alt={f.kind === 'signature' ? 'Signature' : 'Initials'} draggable={false} />}
      </div>
    )
  }
  if (f.kind === 'checkbox') {
    return (
      <div className="qs-ffield" style={style}>
        {f.value === 'true' && (
          // Pen ink, same as the stamped checkmark in the exported PDF (not a UI colour).
          <svg viewBox="0 0 96 96" aria-label="Checked">
            <path d="M17 52 L39 73 L81 23" fill="none" stroke="#111" strokeWidth="12.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
    )
  }
  const size = (f.fontSize ?? 11) * scale
  return (
    <div
      className="qs-ffield qs-ffield-text"
      style={{ ...style, fontSize: size, lineHeight: `${f.h * scale}px`, paddingLeft: TEXT_PAD * scale, fontFamily: TEXT_FONT }}
    >
      {f.value}
    </div>
  )
}
