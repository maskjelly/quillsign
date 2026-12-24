import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { MarkKind, SavedMark } from './types'
import { loadImage, removeBackground, trimCanvas } from '../../lib/image'

export type SignatureTab = 'draw' | 'type' | 'upload'
type Tab = SignatureTab

const INKS = [
  { name: 'Black', value: '#111318' },
  { name: 'Blue', value: '#1c3aa9' },
]

const SCRIPT_FONTS = ['Mrs Saint Delafield', 'Great Vibes', 'Dancing Script', 'Caveat']

interface Props {
  kind: MarkKind
  onCancel: () => void
  /** `method` is how the mark was made (for the signer API's AdoptedMark). */
  onDone: (mark: SavedMark, remember: boolean, method: SignatureTab) => void
  // Optional overrides used by the signer flow (DESIGN.md §5.8.4). Defaults keep Quick Sign unchanged.
  title?: string
  confirmLabel?: string
  initialTab?: SignatureTab
  /** Pre-fills the Type tab instead of the name remembered on this device. */
  initialName?: string
  /** Shown above the footer (e.g. the adoption statement). */
  statement?: ReactNode
  /** false hides "Remember on this device" and never reads or stores the typed name on this device. */
  showRemember?: boolean
  /** Extra class on the backdrop, for feature-specific layout (e.g. a full-height sheet on phones). */
  className?: string
}

export function SignatureModal({
  kind, onCancel, onDone, title, confirmLabel, initialTab, initialName, statement, showRemember = true, className,
}: Props) {
  const [tab, setTab] = useState<Tab>(initialTab ?? 'draw')
  const [ink, setInk] = useState(INKS[0]!.value)
  const [remember, setRemember] = useState(showRemember)
  const [error, setError] = useState<string | null>(null)
  const produce = useRef<() => HTMLCanvasElement | null>(() => null)
  const register = useCallback((fn: () => HTMLCanvasElement | null) => {
    produce.current = fn
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const finish = () => {
    const raw = produce.current()
    const trimmed = raw && trimCanvas(raw)
    if (!trimmed) {
      setError(tab === 'draw' ? 'Draw something first.' : tab === 'type' ? 'Type your name first.' : 'Upload an image first.')
      return
    }
    onDone({ dataUrl: trimmed.toDataURL('image/png'), aspect: trimmed.width / trimmed.height }, remember, tab)
  }

  const label = kind === 'signature' ? 'signature' : 'initials'

  return (
    <div className={className ? `modal-backdrop ${className}` : 'modal-backdrop'} onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="sig-title">
        <header className="modal-head">
          <h2 id="sig-title">{title ?? `Create your ${label}`}</h2>
          <button className="icon-btn" onClick={onCancel} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="tabs" role="tablist">
          {(['draw', 'type', 'upload'] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? 'tab active' : 'tab'}
              onClick={() => {
                setTab(t)
                setError(null)
              }}
            >
              {t === 'draw' ? 'Draw' : t === 'type' ? 'Type' : 'Upload a photo'}
            </button>
          ))}
          <div className="ink-picker" aria-label="Ink colour">
            {INKS.map((i) => (
              <button
                key={i.value}
                className={ink === i.value ? 'swatch on' : 'swatch'}
                style={{ background: i.value }}
                title={`${i.name} ink`}
                aria-label={`${i.name} ink`}
                onClick={() => setInk(i.value)}
              />
            ))}
          </div>
        </div>

        <div className="modal-body">
          {tab === 'draw' && <DrawPad ink={ink} kind={kind} register={register} onInput={() => setError(null)} />}
          {tab === 'type' && (
            <TypePad
              ink={ink}
              kind={kind}
              register={register}
              onInput={() => setError(null)}
              initialName={initialName}
              persist={showRemember}
            />
          )}
          {tab === 'upload' && <UploadPad ink={ink} register={register} onInput={() => setError(null)} onError={setError} />}
        </div>

        {statement && <div className="modal-statement">{statement}</div>}

        <footer className="modal-foot">
          {showRemember && (
            <label className="check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember on this device
            </label>
          )}
          {error && <span className="error-text">{error}</span>}
          <div className="spacer" />
          <button className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary" onClick={finish}>
            {confirmLabel ?? `Use this ${label}`}
          </button>
        </footer>
      </div>
    </div>
  )
}

interface PadProps {
  ink: string
  register: (fn: () => HTMLCanvasElement | null) => void
  onInput: () => void
}

type Pt = { x: number; y: number; t: number }

function DrawPad({ ink, kind, register, onInput }: PadProps & { kind: MarkKind }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokes = useRef<Pt[][]>([])
  const [count, setCount] = useState(0)

  const redraw = () => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    for (const s of strokes.current) drawStroke(ctx, s, ink)
  }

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
  }, [])

  // Re-ink existing strokes when the colour changes.
  useEffect(redraw)

  useEffect(() => {
    register(() => {
      const c = canvasRef.current
      return c && strokes.current.length ? c : null
    })
  }, [register])

  const point = (e: React.PointerEvent): Pt => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top, t: e.timeStamp }
  }

  return (
    <div className="pad-wrap">
      <canvas
        ref={canvasRef}
        className={`draw-pad ${kind}`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          strokes.current.push([point(e)])
          onInput()
          redraw()
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const s = strokes.current[strokes.current.length - 1]!
          const events = e.nativeEvent.getCoalescedEvents?.() ?? []
          if (events.length) {
            const r = canvasRef.current!.getBoundingClientRect()
            for (const ev of events) s.push({ x: ev.clientX - r.left, y: ev.clientY - r.top, t: ev.timeStamp })
          } else s.push(point(e))
          redraw()
        }}
        onPointerUp={() => setCount(strokes.current.length)}
      />
      <div className="pad-baseline" aria-hidden>
        <span>✕</span>
      </div>
      <p className="pad-hint">{count === 0 ? `Sign with your mouse, trackpad, or finger` : '\u00a0'}</p>
      <div className="pad-actions">
        <button
          className="btn small ghost"
          disabled={!count}
          onClick={() => {
            strokes.current.pop()
            setCount(strokes.current.length)
            redraw()
          }}
        >
          Undo stroke
        </button>
        <button
          className="btn small ghost"
          disabled={!count}
          onClick={() => {
            strokes.current = []
            setCount(0)
            redraw()
          }}
        >
          Clear
        </button>
      </div>
    </div>
  )
}

/** Smooth stroke through midpoints, a little thinner when moving fast like a real pen. */
function drawStroke(ctx: CanvasRenderingContext2D, pts: Pt[], ink: string) {
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (pts.length === 1) {
    ctx.beginPath()
    ctx.arc(pts[0]!.x, pts[0]!.y, 1.6, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  let width = 2.8
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    const dist = Math.hypot(b.x - a.x, b.y - a.y)
    const dt = Math.max(1, b.t - a.t)
    const target = Math.max(1.3, Math.min(3.4, 3.6 - (dist / dt) * 0.9))
    width = width * 0.7 + target * 0.3
    const m0 = i === 1 ? a : mid(pts[i - 2]!, a)
    const m1 = mid(a, b)
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(m0.x, m0.y)
    ctx.quadraticCurveTo(a.x, a.y, m1.x, m1.y)
    ctx.stroke()
  }
  const last = pts[pts.length - 1]!
  const m = mid(pts[pts.length - 2]!, last)
  ctx.beginPath()
  ctx.moveTo(m.x, m.y)
  ctx.lineTo(last.x, last.y)
  ctx.stroke()
}

const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, t: b.t })

function TypePad({
  ink, kind, register, onInput, initialName, persist = true,
}: PadProps & { kind: MarkKind; initialName?: string; persist?: boolean }) {
  const [name, setName] = useState(() => initialName ?? (persist ? localStorage.getItem('quillsign.name') : null) ?? '')
  const [font, setFont] = useState(SCRIPT_FONTS[0])
  const value = kind === 'initials' ? initialsOf(name) : name

  useEffect(() => {
    register(() => {
      if (!value.trim()) return null
      if (persist) localStorage.setItem('quillsign.name', name)
      const size = 120
      const c = document.createElement('canvas')
      const ctx = c.getContext('2d')!
      ctx.font = `${size}px "${font}"`
      const w = ctx.measureText(value).width
      c.width = Math.ceil(w + size)
      c.height = Math.ceil(size * 1.8)
      ctx.font = `${size}px "${font}"`
      ctx.fillStyle = ink
      ctx.textBaseline = 'middle'
      ctx.fillText(value, size / 2, c.height / 2)
      return c
    })
  }, [register, value, font, ink, name, persist])

  return (
    <div className="type-pad">
      <input
        className="name-input"
        autoFocus
        placeholder="Your full name"
        value={name}
        onChange={(e) => {
          setName(e.target.value)
          onInput()
        }}
      />
      <div className="font-grid">
        {SCRIPT_FONTS.map((f) => (
          <button key={f} className={font === f ? 'font-card on' : 'font-card'} onClick={() => setFont(f)}>
            <span style={{ fontFamily: `"${f}"`, color: ink }}>{value || (kind === 'initials' ? 'AB' : 'Your name')}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function initialsOf(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

function UploadPad({ ink, register, onInput, onError }: PadProps & { onError: (msg: string) => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [strength, setStrength] = useState(0.4)
  const [recolor, setRecolor] = useState(true)
  const previewRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const out = img ? removeBackground(img, strength, recolor ? ink : undefined) : null
    const pv = previewRef.current
    if (pv && out) {
      pv.width = out.width
      pv.height = out.height
      const ctx = pv.getContext('2d')!
      ctx.clearRect(0, 0, pv.width, pv.height)
      ctx.drawImage(out, 0, 0)
    }
    register(() => out)
  }, [img, strength, recolor, ink, register])

  const onFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const url = URL.createObjectURL(file)
      setImg(await loadImage(url))
      onInput()
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not read that image')
    }
  }

  return (
    <div className="upload-pad">
      {!img ? (
        <label className="upload-drop">
          <input type="file" accept="image/*" capture="environment" onChange={(e) => onFile(e.target.files?.[0])} hidden />
          <strong>Choose a photo of your signature</strong>
          <span>Sign on white paper, snap a photo. The paper background gets removed automatically.</span>
        </label>
      ) : (
        <>
          <div className="upload-preview checker">
            <canvas ref={previewRef} />
          </div>
          <div className="upload-controls">
            <label>
              Background removal
              <input type="range" min={0} max={1} step={0.05} value={strength} onChange={(e) => setStrength(+e.target.value)} />
            </label>
            <label className="check">
              <input type="checkbox" checked={recolor} onChange={(e) => setRecolor(e.target.checked)} />
              Use chosen ink colour
            </label>
            <label className="btn small ghost">
              Choose another
              <input type="file" accept="image/*" onChange={(e) => onFile(e.target.files?.[0])} hidden />
            </label>
          </div>
        </>
      )}
    </div>
  )
}
