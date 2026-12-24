import { Eraser, MousePointer2, Pointer, Undo2, X } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { MarkKind } from '../types'
import { Button, SegmentedControl } from '../../../ui'
import { canPointerLock, drawStroke, hasFinePointer, InkBuilder, pressureOf, type Stroke } from './ink'

type Mode = 'trackpad' | 'drag'

interface Props {
  ink: string
  kind: MarkKind
  register: (fn: () => HTMLCanvasElement | null) => void
  onInput: () => void
}

/** Pen lifts after this long without trackpad movement (like Preview's trackpad signature). */
const LIFT_MS = 180
/** A press that moves less than this is a click (starts trackpad signing), not a drag stroke. */
const CLICK_SLOP = 4
/** Touches within this long of a pen contact are treated as a resting palm. */
const PALM_MS = 800

/**
 * Signature drawing pad.
 * - Drag: press and draw with mouse, finger or stylus (pressure-sensitive where reported).
 * - Trackpad (fine pointer + hover devices): click once, the pad captures the pointer, and moving a
 *   finger on the trackpad inks without holding the button; the pen lifts when the finger rests,
 *   or while Option/Alt is held. Any key or click finishes. Falls back to Drag without Pointer Lock.
 */
export function DrawPad({ ink, kind, register, onInput }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dotRef = useRef<HTMLDivElement>(null)
  const strokes = useRef<Stroke[]>([])
  const builder = useRef(new InkBuilder())
  const frame = useRef(0)
  const [count, setCount] = useState(0)
  const [fine] = useState(hasFinePointer)
  const lockable = useRef(canPointerLock())
  const [mode, setMode] = useState<Mode>(() => (fine && lockable.current ? 'trackpad' : 'drag'))
  const [active, setActive] = useState(false) // trackpad session running (pointer locked)
  const [announce, setAnnounce] = useState('')
  const [kbdFocus, setKbdFocus] = useState(false)
  const hintId = useId()
  const label = kind === 'signature' ? 'signature' : 'initials'

  // Drag-mode gesture state.
  const drag = useRef<{ id: number; x: number; y: number; stroke: Stroke | null; type: string } | null>(null)
  const lastPen = useRef(-Infinity)
  // Trackpad session state.
  const pen = useRef({ x: 0, y: 0, stroke: null as Stroke | null, timer: 0, alt: false })
  const endedAt = useRef(-Infinity)

  const redraw = useCallback(() => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    for (const s of strokes.current) drawStroke(ctx, s, ink)
  }, [ink])

  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(redraw)
  }, [redraw])

  useEffect(() => {
    const c = canvasRef.current!
    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      const r = c.getBoundingClientRect()
      c.width = Math.round(r.width * dpr)
      c.height = Math.round(r.height * dpr)
      redraw()
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(c)
    return () => ro.disconnect()
  }, [redraw])

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  useEffect(() => {
    register(() => {
      const c = canvasRef.current
      if (!c || !strokes.current.length) return null
      redraw() // flush any pending frame so the export has every point
      return c
    })
  }, [register, redraw])

  const commit = useCallback(
    (s: Stroke) => {
      strokes.current.push(s)
      setCount(strokes.current.length)
      onInput()
    },
    [onInput],
  )

  /* ---------- Trackpad mode (Pointer Lock) ---------- */

  const placeDot = () => {
    const d = dotRef.current
    if (d) d.style.transform = `translate(${pen.current.x}px, ${pen.current.y}px)`
  }

  const liftPen = useCallback(() => {
    clearTimeout(pen.current.timer)
    pen.current.stroke = null
    dotRef.current?.classList.remove('inking')
  }, [])

  const startTrackpad = (x?: number, y?: number) => {
    const c = canvasRef.current
    if (!c) return
    const r = c.getBoundingClientRect()
    pen.current.x = clamp(x ?? r.width * 0.12, 0, r.width)
    pen.current.y = clamp(y ?? r.height * 0.62, 0, r.height)
    pen.current.stroke = null
    pen.current.alt = false
    placeDot()
    try {
      const p = c.requestPointerLock() as unknown as Promise<void> | undefined
      p?.catch?.(() => fallBack())
    } catch {
      fallBack()
    }
  }

  const fallBack = () => {
    lockable.current = false
    setMode('drag')
    setActive(false)
    setAnnounce('Trackpad signing is not available in this browser. Click and drag to sign instead.')
  }

  const finishTrackpad = () => {
    if (document.pointerLockElement === canvasRef.current) document.exitPointerLock()
  }

  useEffect(() => {
    const onChange = () => {
      const locked = document.pointerLockElement === canvasRef.current && !!canvasRef.current
      setActive(locked)
      if (!locked) {
        liftPen()
        endedAt.current = performance.now()
      }
      setAnnounce(locked ? 'Trackpad signing started. Move one finger on your trackpad to sign. Press any key when finished.' : '')
    }
    const onError = () => fallBack()
    document.addEventListener('pointerlockchange', onChange)
    document.addEventListener('pointerlockerror', onError)
    return () => {
      document.removeEventListener('pointerlockchange', onChange)
      document.removeEventListener('pointerlockerror', onError)
      if (document.pointerLockElement === canvasRef.current) document.exitPointerLock()
    }
  }, [liftPen])

  // While signing (and just after Esc released the lock), keys finish the session and must not reach
  // the dialog (Esc would close it, Enter/Space would press a focused button).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const locked = document.pointerLockElement === canvasRef.current && !!canvasRef.current
      if (!locked && performance.now() - endedAt.current > 400) return
      if (e.key === 'Alt') {
        pen.current.alt = e.type === 'keydown'
        if (pen.current.alt) liftPen()
        e.preventDefault()
        return
      }
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.type === 'keydown' && locked) finishTrackpad()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
    }
  }, [liftPen])

  const trackpadMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!
    const r = c.getBoundingClientRect()
    const p = pen.current
    const lifted = p.alt || e.altKey
    const samples = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const ev of samples.length ? samples : [e.nativeEvent]) {
      p.x = clamp(p.x + ev.movementX, 0, r.width)
      p.y = clamp(p.y + ev.movementY, 0, r.height)
      if (lifted) continue
      if (!p.stroke) {
        p.stroke = builder.current.start(p.x, p.y, ev.timeStamp, pressureOf(ev))
        commit(p.stroke)
      } else builder.current.add(p.stroke, p.x, p.y, ev.timeStamp, pressureOf(ev))
    }
    placeDot()
    if (lifted) {
      liftPen()
      return
    }
    dotRef.current?.classList.add('inking')
    clearTimeout(p.timer)
    p.timer = window.setTimeout(liftPen, LIFT_MS)
    schedule()
  }

  /* ---------- Direct drawing (mouse drag, touch, pen) ---------- */

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (active) {
      e.preventDefault()
      finishTrackpad()
      return
    }
    if (drag.current) return // one pointer at a time (second finger, palm)
    if (e.pointerType === 'pen') lastPen.current = Infinity
    else if (e.pointerType === 'touch' && performance.now() - lastPen.current < PALM_MS) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = local(e)
    drag.current = { id: e.pointerId, x, y, stroke: null, type: e.pointerType }
    // Mouse in trackpad mode: wait to see whether this is a click (start trackpad signing) or a drag.
    if (!(mode === 'trackpad' && e.pointerType === 'mouse')) {
      drag.current.stroke = builder.current.start(x, y, e.timeStamp, pressureOf(e.nativeEvent))
      commit(drag.current.stroke)
      schedule()
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (active) {
      trackpadMove(e)
      return
    }
    const g = drag.current
    if (!g || g.id !== e.pointerId) return
    if (!g.stroke) {
      const { x, y } = local(e)
      if (Math.hypot(x - g.x, y - g.y) < CLICK_SLOP) return
      g.stroke = builder.current.start(g.x, g.y, e.timeStamp, pressureOf(e.nativeEvent))
      commit(g.stroke)
    }
    const samples = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const ev of samples.length ? samples : [e.nativeEvent]) {
      const { x, y } = local(ev)
      builder.current.add(g.stroke, x, y, ev.timeStamp, pressureOf(ev))
    }
    schedule()
  }

  const onPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const g = drag.current
    if (!g || g.id !== e.pointerId) return
    drag.current = null
    if (g.type === 'pen') lastPen.current = performance.now()
    if (!g.stroke && e.type === 'pointerup' && mode === 'trackpad' && lockable.current) startTrackpad(g.x, g.y)
    schedule()
  }

  const changeMode = (m: Mode) => {
    setMode(m)
    setAnnounce(
      m === 'trackpad'
        ? 'Trackpad mode. Click the pad, then sign by moving one finger on your trackpad, without clicking.'
        : 'Click and drag mode. Hold the button down while you draw.',
    )
  }

  const hint = kbdFocus
    ? 'Drawing needs a mouse, trackpad or touch. Using a keyboard? Choose the Type tab instead.'
    : mode === 'trackpad'
      ? 'Click here, then sign with one finger on your trackpad'
      : fine
        ? 'Click and drag to sign'
        : 'Sign with your finger or stylus'

  return (
    <div className="pad-wrap">
      {fine && lockable.current && (
        <div className="pad-mode">
          <SegmentedControl
            size="sm"
            label="Drawing method"
            value={mode}
            onChange={changeMode}
            options={[
              { value: 'trackpad', label: 'Trackpad', icon: <Pointer aria-hidden /> },
              { value: 'drag', label: 'Click and drag', icon: <MousePointer2 aria-hidden /> },
            ]}
          />
        </div>
      )}
      <div className={`pad-paper qs-on-page${active ? ' is-tracking' : ''}`}>
        <canvas
          ref={canvasRef}
          className={`draw-pad ${kind}${mode === 'trackpad' ? ' trackpad' : ''}`}
          tabIndex={0}
          aria-label={`Drawing area for your ${label}`}
          aria-describedby={hintId}
          onFocus={(e) => setKbdFocus(e.currentTarget.matches(':focus-visible'))}
          onBlur={() => setKbdFocus(false)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onContextMenu={(e) => active && e.preventDefault()}
        />
        <div ref={dotRef} className="pad-pen" hidden={!active} aria-hidden />
        {!active && (count === 0 || kbdFocus) && (
          <p className="pad-hint" aria-hidden>
            {hint}
          </p>
        )}
        <span id={hintId} className="qs-visually-hidden">
          {mode === 'trackpad'
            ? 'Click, then move one finger on your trackpad to sign. Press any key when finished.'
            : 'Press and drag to sign.'}{' '}
          Using a keyboard? Choose the Type tab instead.
        </span>
        <div className="pad-baseline" aria-hidden>
          <X className="pad-baseline-x" size={14} strokeWidth={2} />
          <span className="pad-baseline-caption">Sign above</span>
        </div>
      </div>
      {active && (
        <div className="pad-tracking-hint" aria-hidden>
          <span>
            <strong>Use your trackpad to sign.</strong> Press any key when finished.
          </span>
          <span className="pad-tracking-sub">Rest your finger to lift the pen · hold ⌥ Option to move without drawing</span>
        </div>
      )}
      <p className="qs-visually-hidden" aria-live="polite">
        {announce}
      </p>
      <div className="pad-actions" hidden={active}>
        {mode === 'trackpad' && !active && (
          <Button variant="secondary" size="sm" className="pad-start" leadingIcon={<Pointer size={14} aria-hidden />} onClick={() => startTrackpad()}>
            {count ? 'Continue signing' : 'Start signing'}
          </Button>
        )}
        <div className="spacer" />
        <Button
          variant="subtle"
          size="sm"
          leadingIcon={<Undo2 size={14} aria-hidden />}
          disabled={!count}
          onClick={() => {
            strokes.current.pop()
            setCount(strokes.current.length)
            redraw()
          }}
        >
          Undo stroke
        </Button>
        <Button
          variant="subtle"
          size="sm"
          leadingIcon={<Eraser size={14} aria-hidden />}
          disabled={!count}
          onClick={() => {
            strokes.current = []
            setCount(0)
            redraw()
          }}
        >
          Clear
        </Button>
      </div>
    </div>
  )
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
