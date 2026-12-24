import { ArrowLeft, Lock, RefreshCw, Smartphone } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { loadImage } from '../../lib/image'
import { createPair, DrawingRejected, pollPair, RelayError } from '../../lib/phone-relay'
import { Button, Spinner } from '../../ui'
import './phone-handoff.css'

// "Draw on your phone" panel inside the signature dialog's Draw tab (task #236). Shows a QR code for /draw/:pairId
// with the AES-GCM key in the fragment, polls the relay, decrypts, and offers the drawing to the dialog's
// "Use this signature" button through `register` (re-inked in the chosen colour).

interface Props {
  ink: string
  register: (fn: () => HTMLCanvasElement | null) => void
  onInput: () => void
  onBack: () => void
}

type State =
  | { s: 'starting' }
  | { s: 'waiting'; qr: string; link: string; expiresAt: number }
  | { s: 'received'; img: HTMLImageElement }
  | { s: 'expired' }
  | { s: 'error'; message: string }

const POLL_MS = 1500

export function PhoneHandoff({ ink, register, onInput, onBack }: Props) {
  const [state, setState] = useState<State>({ s: 'starting' })
  const [attempt, setAttempt] = useState(0)
  const previewRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const ctl = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    ;(async () => {
      try {
        const [{ pair, key, link }, { renderSVG }] = await Promise.all([createPair(), import('uqr')])
        if (ctl.signal.aborted) return
        const expiresAt = new Date(pair.expiresAt).getTime()
        setState({ s: 'waiting', qr: renderSVG(link, { border: 2, ecc: 'M' }), link, expiresAt })
        const tick = async () => {
          if (ctl.signal.aborted) return
          if (Date.now() >= expiresAt) return setState({ s: 'expired' })
          try {
            const png = await pollPair(pair, key, ctl.signal)
            if (png) {
              // pollPair has checked the PNG header's width/height against DRAWING_MAX_* before this decode.
              const url = URL.createObjectURL(png)
              let img: HTMLImageElement
              try {
                img = await loadImage(url)
              } finally {
                URL.revokeObjectURL(url)
              }
              if (!ctl.signal.aborted) {
                setState({ s: 'received', img })
                onInput()
              }
              return
            }
          } catch (e) {
            if (ctl.signal.aborted) return
            if (e instanceof RelayError && e.status === 404) return setState({ s: 'expired' })
            if (e instanceof DrawingRejected) return setState({ s: 'error', message: 'The drawing from your phone was too large or not an image. Show a new code and try again.' })
            if (!(e instanceof RelayError)) return setState({ s: 'error', message: 'The drawing could not be decrypted. Show a new code and try again.' })
            // Transient (rate limit, network): keep polling.
          }
          timer = setTimeout(tick, POLL_MS)
        }
        timer = setTimeout(tick, POLL_MS)
      } catch (e) {
        if (!ctl.signal.aborted) setState({ s: 'error', message: e instanceof Error ? e.message : 'Could not start phone signing.' })
      }
    })()
    return () => {
      ctl.abort()
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one pair per attempt
  }, [attempt])

  // The received drawing, re-inked in the dialog's colour; it is what "Use this signature" stamps.
  useEffect(() => {
    if (state.s !== 'received') {
      register(() => null)
      return
    }
    const c = document.createElement('canvas')
    c.width = state.img.naturalWidth
    c.height = state.img.naturalHeight
    const ctx = c.getContext('2d')!
    ctx.drawImage(state.img, 0, 0)
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = ink
    ctx.fillRect(0, 0, c.width, c.height)
    const pv = previewRef.current
    if (pv) {
      pv.width = c.width
      pv.height = c.height
      pv.getContext('2d')!.drawImage(c, 0, 0)
    }
    register(() => c)
  }, [state, ink, register])

  const restart = () => {
    setState({ s: 'starting' })
    setAttempt((n) => n + 1)
  }

  return (
    <div className="qs-phone">
      {state.s === 'received' ? (
        <div className="qs-phone-received">
          <div className="pad-paper qs-on-page qs-phone-preview">
            <canvas ref={previewRef} aria-label="Signature drawn on your phone" />
          </div>
          <p className="qs-phone-note">Received from your phone. Use it, or draw again.</p>
        </div>
      ) : (
        <div className="qs-phone-pair">
          <div className="qs-phone-qr qs-on-page" aria-live="polite">
            {state.s === 'waiting' ? (
              <div className="qs-phone-qr-svg" role="img" aria-label="QR code that opens the drawing page on your phone" dangerouslySetInnerHTML={{ __html: state.qr }} />
            ) : state.s === 'starting' ? (
              <Spinner size={20} />
            ) : (
              <Button variant="secondary" size="sm" leadingIcon={<RefreshCw size={14} aria-hidden />} onClick={restart}>
                Show a new code
              </Button>
            )}
          </div>
          <div className="qs-phone-copy">
            <h3>
              <Smartphone size={16} aria-hidden /> Draw on your phone
            </h3>
            <ol>
              <li>Point your phone's camera at the code.</li>
              <li>Sign with your finger and tap Done.</li>
              <li>Your signature appears here.</li>
            </ol>
            {state.s === 'waiting' && (
              <p className="qs-phone-status">
                <Spinner size={12} /> Waiting for your phone…
              </p>
            )}
            {state.s === 'expired' && <p className="qs-phone-status">This code expired. Show a new one to continue.</p>}
            {state.s === 'error' && <p className="qs-phone-status error-text">{state.message}</p>}
            <p className="qs-phone-privacy">
              <Lock size={12} aria-hidden />
              <span>
                Your document stays on this computer. Only the encrypted signature drawing passes through our server.
              </span>
            </p>
          </div>
        </div>
      )}
      <div className="pad-actions qs-phone-actions">
        <Button variant="subtle" size="sm" leadingIcon={<ArrowLeft size={14} aria-hidden />} onClick={onBack}>
          Draw here instead
        </Button>
        {state.s === 'received' && (
          <Button variant="subtle" size="sm" leadingIcon={<RefreshCw size={14} aria-hidden />} onClick={restart}>
            Draw again on phone
          </Button>
        )}
      </div>
    </div>
  )
}
