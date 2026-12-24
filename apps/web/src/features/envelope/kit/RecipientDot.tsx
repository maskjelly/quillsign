import { recipientColorStyle } from '../../../components/pdf/recipients'
import './kit.css'

/** 10px recipient colour dot for lists and selectors (DESIGN.md §3.3); dashed when the slot is reused. */
export function RecipientDot({ colorIndex, dashed }: { colorIndex: number; dashed?: boolean }) {
  return <span className={`qsx-dot${dashed ? ' dashed' : ''}`} style={recipientColorStyle(colorIndex)} aria-hidden />
}
