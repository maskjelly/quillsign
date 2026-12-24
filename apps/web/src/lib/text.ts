// Browser-side text measuring for field boxes. The metrics shared with the PDF stamper
// (TEXT_PAD, LINE_FACTOR, baselineOffset) live in @quillsign/core so screen and PDF line up.
import { TEXT_PAD } from '@quillsign/core'

export { LINE_FACTOR, TEXT_PAD, baselineOffset } from '@quillsign/core'

export const TEXT_FONT = 'Helvetica, Arial, sans-serif'

let measureCtx: CanvasRenderingContext2D | null = null
export function measureText(text: string, size: number) {
  measureCtx ??= document.createElement('canvas').getContext('2d')!
  measureCtx.font = `${size}px ${TEXT_FONT}`
  return measureCtx.measureText(text).width
}

export function textFieldWidth(text: string, size: number, placeholder = 'Type here') {
  return Math.max(size * 3, measureText(text || placeholder, size) + TEXT_PAD * 2 + 4)
}
