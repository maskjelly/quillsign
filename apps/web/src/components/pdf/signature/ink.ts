// Ink engine for the signature pad: turns pointer samples into a pen-like stroke.
// Points are in CSS pixels; each carries the width it was drawn at, computed once at input time
// from pressure (pen, Force Touch) or else from speed (faster = thinner), so redraws are stable.

export interface InkPoint {
  x: number
  y: number
  t: number
  /** Stroke width at this point, CSS px. */
  w: number
}

export type Stroke = InkPoint[]

/** Base width of the nib, CSS px (signature vs initials share it; the pad scales with the box). */
export const NIB = 2.6

/**
 * Real pressure from this event, 0..1, or null when the device does not report any.
 * Mice report 0.5 while a button is down (and 0 when hovering), which is not pressure.
 */
export function pressureOf(e: PointerEvent | MouseEvent): number | null {
  const pe = e as PointerEvent
  if (pe.pointerType === 'pen' || (pe.pointerType === 'touch' && pe.pressure > 0 && pe.pressure !== 0.5 && pe.pressure !== 1)) {
    return pe.pressure > 0 ? pe.pressure : null
  }
  // Safari Force Touch trackpads: webkitForce is 1 at a normal click, up to 3 at a deep press.
  const force = (e as MouseEvent & { webkitForce?: number }).webkitForce
  if (typeof force === 'number' && force > 1) return Math.min(1, 0.45 + (force - 1) * 0.3)
  return null
}

/** Builds strokes point by point and keeps the width model's running state. */
export class InkBuilder {
  private last: InkPoint | null = null

  start(x: number, y: number, t: number, pressure: number | null): Stroke {
    const w = pressure != null ? widthFromPressure(pressure) : NIB * 0.85
    const p = { x, y, t, w: w * 0.7 }
    this.last = p
    return [p]
  }

  /** Appends a sample; drops samples closer than half a pixel (noise from coalesced events). */
  add(stroke: Stroke, x: number, y: number, t: number, pressure: number | null) {
    const a = this.last ?? stroke[stroke.length - 1]
    if (!a) return
    const dist = Math.hypot(x - a.x, y - a.y)
    if (dist < 0.5) return
    const dt = Math.max(1, t - a.t)
    const target = pressure != null ? widthFromPressure(pressure) : widthFromSpeed(dist / dt)
    // Low-pass so width never jumps between neighbouring samples.
    const w = a.w * 0.6 + target * 0.4
    const p = { x, y, t, w }
    stroke.push(p)
    this.last = p
  }
}

const widthFromPressure = (p: number) => NIB * (0.35 + 1.1 * Math.min(1, Math.max(0, p)))
const widthFromSpeed = (v: number) => NIB * clamp(1.3 - 0.42 * v, 0.42, 1.25)
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/**
 * Draws a stroke as quadratic curves through the midpoints of its samples (smooth, no corners),
 * each segment at the average width of its ends, with round caps so segments join seamlessly.
 */
export function drawStroke(ctx: CanvasRenderingContext2D, pts: Stroke, ink: string) {
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const first = pts[0]
  if (!first) return
  if (pts.length === 1) {
    ctx.beginPath()
    ctx.arc(first.x, first.y, Math.max(1.2, first.w / 1.6), 0, Math.PI * 2)
    ctx.fill()
    return
  }
  let from = { x: first.x, y: first.y }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    const to = i === pts.length - 1 ? b : mid(a, b)
    ctx.lineWidth = i === 1 ? a.w : (a.w + b.w) / 2
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    if (i === 1) ctx.lineTo(to.x, to.y)
    else ctx.quadraticCurveTo(a.x, a.y, to.x, to.y)
    ctx.stroke()
    from = to
  }
}

const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** True on devices with a precise pointer that can hover (mouse or trackpad). */
export function hasFinePointer() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(any-pointer: fine) and (any-hover: hover)').matches
}

/** True when the browser supports Pointer Lock on elements. */
export function canPointerLock() {
  return typeof document !== 'undefined' && 'pointerLockElement' in document && typeof HTMLElement.prototype.requestPointerLock === 'function'
}
