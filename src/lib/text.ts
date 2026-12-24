// Shared text metrics so on-screen text fields and the exported PDF line up.
export const TEXT_PAD = 2
export const LINE_FACTOR = 1.4 // field height = fontSize * LINE_FACTOR
export const TEXT_FONT = 'Helvetica, Arial, sans-serif'

/** Baseline offset from the field's top edge (Arial/Helvetica metrics, text vertically centred). */
export function baselineOffset(h: number, size: number) {
  return (h - 1.117 * size) / 2 + 0.905 * size
}

let measureCtx: CanvasRenderingContext2D | null = null
export function measureText(text: string, size: number) {
  measureCtx ??= document.createElement('canvas').getContext('2d')!
  measureCtx.font = `${size}px ${TEXT_FONT}`
  return measureCtx.measureText(text).width
}

export function textFieldWidth(text: string, size: number, placeholder = 'Type here') {
  return Math.max(size * 3, measureText(text || placeholder, size) + TEXT_PAD * 2 + 4)
}
