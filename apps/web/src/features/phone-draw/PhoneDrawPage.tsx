import { Check, CircleAlert, Eraser, Lock, Undo2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { Logo } from '../../app/Logo'
import { drawStroke, InkBuilder, pressureOf, type Stroke } from '../../components/pdf/signature/ink'
import { trimCanvas } from '../../lib/image'
import { fitScale, keyFromFragment, RelayError, sendDrawing, writeTokenFromFragment } from '../../lib/phone-relay'
import { Button } from '../../ui'
import './phone-draw.css'

// "Sign on your phone" (task #236): the page the desktop's QR code opens. Full-screen finger pad; Done encrypts
// the trimmed PNG with the key from the URL fragment (never sent to the server) and uploads only ciphertext.

const INK = '#111318'
/** Keeps the upload well under the relay's 256 KB cap at any device pixel ratio. */
const MAX_EXPORT_WIDTH = 1200

type Phase = { s: 'drawing' } | { s: 'sending' } | { s: 'sent' } | { s: 'error'; message: string; fatal: boolean }

export default function PhoneDrawPage() {
  const { pairId = '' } = useParams()
  const [key, setKey] = useState<CryptoKey | null | undefined>(undefined)
  const [writeToken] = useState(() => writeTokenFromFragment(window.location.hash))
  const [phase, setPhase] = useState<Phase>({ s: 'drawing' })
  const [count, setCount] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokes = useRef<Stroke[]>([])
  const builder = useRef(new InkBuilder())
  const frame = useRef(0)

  useEffect(() => {
    document.title = 'Sign on your phone · Quillsign'
    void keyFromFragment(window.location.hash).then((k) => setKey(writeToken ? k : null))
  }, [])

  const redraw = useCallback(() => {
    frame.current = 0
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    for (const s of strokes.current) drawStroke(ctx, s, INK)
  }, [])
  const schedule = () => {
    if (!frame.current) frame.current = requestAnimationFrame(redraw)
  }

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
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
  }, [redraw, key])

  const pos = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const done = async () => {
    if (!key || !writeToken || !strokes.current.length) return
    redraw()
    const trimmed = trimCanvas(canvasRef.current!, 12)
    if (!trimmed) return
    let out = trimmed
    // Within the desktop's accepted size (DRAWING_MAX_*: it checks the PNG header) and well under the relay cap.
    const scale = fitScale(trimmed.width, trimmed.height, MAX_EXPORT_WIDTH)
    if (scale < 1) {
      out = document.createElement('canvas')
      out.width = Math.max(1, Math.floor(trimmed.width * scale))
      out.height = Math.max(1, Math.floor(trimmed.height * scale))
      out.getContext('2d')!.drawImage(trimmed, 0, 0, out.width, out.height)
    }
    setPhase({ s: 'sending' })
    try {
      const png = await new Promise<Blob>((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error('export'))), 'image/png'))
      await sendDrawing(pairId, key, writeToken, png)
      setPhase({ s: 'sent' })
    } catch (e) {
      if (e instanceof RelayError && (e.status === 404 || e.status === 409)) {
        setPhase({ s: 'error', message: e.status === 409 ? 'A signature was already sent with this code.' : e.message, fatal: true })
      } else {
        setPhase({ s: 'error', message: 'Could not send your signature. Check your connection and try again.', fatal: false })
      }
    }
  }

  if (key === undefined) return <main className="qs-pd" />
  if (key === null || !pairId || phase.s === 'sent' || (phase.s === 'error' && phase.fatal)) {
    const sent = phase.s === 'sent'
    return (
      <main className="qs-pd qs-pd--message">
        <Logo size="sm" />
        <span className={sent ? 'qs-pd-badge qs-pd-badge--ok' : 'qs-pd-badge'} aria-hidden>
          {sent ? <Check size={22} /> : <CircleAlert size={22} />}
        </span>
        <h1>{sent ? 'Sent to your computer' : 'This link can’t be used'}</h1>
        <p>
          {sent
            ? 'Your signature is on your computer now. You can close this page.'
            : phase.s === 'error'
              ? phase.message
              : 'The link is incomplete. Scan the QR code on your computer again.'}
        </p>
      </main>
    )
  }

  const busy = phase.s === 'sending'
  return (
    <main className="qs-pd">
      <header className="qs-pd-head">
        <Logo size="sm" />
        <span className="qs-pd-lock">
          <Lock size={12} aria-hidden /> End-to-end encrypted
        </span>
      </header>
      <h1 className="qs-pd-title">Sign with your finger</h1>
      <div className="qs-pd-paper qs-on-page">
        <canvas
          ref={canvasRef}
          className="qs-pd-canvas"
          aria-label="Drawing area for your signature"
          onPointerDown={(e) => {
            if (busy) return
            e.currentTarget.setPointerCapture(e.pointerId)
            const { x, y } = pos(e)
            strokes.current.push(builder.current.start(x, y, e.timeStamp, pressureOf(e.nativeEvent)))
            setCount(strokes.current.length)
            if (phase.s === 'error') setPhase({ s: 'drawing' })
            schedule()
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const s = strokes.current[strokes.current.length - 1]
            if (!s) return
            const evs = e.nativeEvent.getCoalescedEvents?.() ?? []
            for (const ev of evs.length ? evs : [e.nativeEvent]) {
              const { x, y } = pos(ev)
              builder.current.add(s, x, y, ev.timeStamp, pressureOf(ev))
            }
            schedule()
          }}
        />
        {count === 0 && (
          <p className="qs-pd-hint" aria-hidden>
            Sign here
          </p>
        )}
        <div className="qs-pd-baseline" aria-hidden>
          <X size={14} strokeWidth={2} />
        </div>
      </div>
      {phase.s === 'error' && (
        <p className="qs-pd-error error-text" role="alert">
          <CircleAlert size={14} aria-hidden /> {phase.message}
        </p>
      )}
      <footer className="qs-pd-foot">
        <Button
          variant="subtle"
          leadingIcon={<Undo2 size={16} aria-hidden />}
          disabled={!count || busy}
          onClick={() => {
            strokes.current.pop()
            setCount(strokes.current.length)
            redraw()
          }}
        >
          Undo
        </Button>
        <Button
          variant="subtle"
          leadingIcon={<Eraser size={16} aria-hidden />}
          disabled={!count || busy}
          onClick={() => {
            strokes.current = []
            setCount(0)
            redraw()
          }}
        >
          Clear
        </Button>
        <div className="spacer" />
        <Button variant="primary" size="lg" disabled={!count} loading={busy} onClick={done}>
          Done
        </Button>
      </footer>
    </main>
  )
}
