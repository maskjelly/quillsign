import { ArrowRight, Lock } from 'lucide-react'
import { forwardRef, useRef } from 'react'
import { Button, Dropzone, LinkButton } from '../../ui'
import { HeroFloaters } from '../marketing/landing/HeroFloaters'
import { useMediaQuery } from './useMediaQuery'

/**
 * Above-the-fold Quick Sign hero (DESIGN.md v2 §5.1, §1.4 point 12): headline and two calls to
 * action on the left, the live drop zone at the front of a layered product composition on the right.
 * Dropping a PDF anywhere on the page is handled by QuickSignPage; nothing here touches the network.
 */
export const LandingHero = forwardRef<HTMLDivElement, { onFile: (f: File) => void; busy: boolean }>(function LandingHero(
  { onFile, busy },
  ref,
) {
  const phone = useMediaQuery('(max-width: 760px)')
  const stage = useRef<HTMLDivElement>(null)
  const choose = () => stage.current?.querySelector<HTMLButtonElement>('button.qs-dropzone')?.click()

  return (
    <main className="qs-quick-hero" ref={ref}>
      <div className="qs-hero-wash" aria-hidden />
      <div className="qs-hero-inner">
        <div className="qs-hero-copy">
          <p className="qs-hero-chip">
            <span className="qs-hero-chip-dot" aria-hidden />
            Free <span aria-hidden>·</span> No account <span aria-hidden>·</span> Nothing uploaded
          </p>
          <h1 className="qs-hero-title">Sign any PDF in your browser.</h1>
          <p className="qs-hero-lede">No printing, no scanning. Add your signature and download it signed.</p>
        </div>

        <div className="qs-hero-ctas">
          <Button variant="primary" size="lg" className="qs-hero-cta-main" disabled={busy} onClick={choose}>
            Sign a PDF now
          </Button>
          <LinkButton to="/envelopes/new" variant="secondary" size="lg" trailingIcon={<ArrowRight size={16} aria-hidden />}>
            Send for signature
          </LinkButton>
          <p className="qs-hero-private">
            <Lock size={14} aria-hidden /> Your document never leaves this device. Nothing is uploaded.
          </p>
        </div>

        <div className="qs-hero-stage" ref={stage}>
          <HeroFloaters />
          <div className="qs-hero-card">
            <Dropzone
              variant="hero"
              className="qs-quick-dropzone"
              disabled={busy}
              onFiles={(files) => files[0] && onFile(files[0])}
              title={busy ? 'Opening…' : phone ? 'Choose a PDF' : 'Drop a PDF here'}
              hint={phone ? 'It opens right here on your phone' : 'or click to choose a file'}
            />
          </div>
        </div>
      </div>
    </main>
  )
})
