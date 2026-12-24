// Shared text metrics so on-screen text fields and the stamped PDF line up (moved from the MVP).
export const TEXT_PAD = 2
export const LINE_FACTOR = 1.4 // field height = fontSize * LINE_FACTOR
export const DEFAULT_FONT_SIZE = 11
/** Stamped text shrinks to fit its box, but never below this size. */
export const MIN_FIT_FONT_SIZE = 6

/** Baseline offset from the field's top edge (Arial/Helvetica metrics, text vertically centred). */
export function baselineOffset(h: number, size: number): number {
  return (h - 1.117 * size) / 2 + 0.905 * size
}
