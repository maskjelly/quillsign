import { Check } from 'lucide-react'
import { forwardRef, useRef } from 'react'
import { Link } from 'react-router'
import { Dropzone } from '../../ui'
import { HeroProductCard } from '../marketing/landing/HeroProductCard'
import { useMediaQuery } from './useMediaQuery'
import '../marketing/marketing.css'

/**
 * Above-the-fold Quick Sign hero (design v3 D): headline, two calls to action and the live drop zone on
 * the left, a Quick Sign product card on a blue colour field on the right. Dropping a PDF anywhere on the
 * page is handled by QuickSignPage; nothing here touches the network.
 */
export const LandingHero = forwardRef<HTMLDivElement, { onFile: (f: File) => void; busy: boolean }>(function LandingHero(
  { onFile, busy },
  ref,
) {
  const phone = useMediaQuery('(max-width: 760px)')
  const zone = useRef<HTMLDivElement>(null)
  const choose = () => zone.current?.querySelector<HTMLButtonElement>('button.qs-dropzone')?.click()

  return (
    <main className="lp-scope lp-hero-main" ref={ref}>
      <div className="lp-rail lp-hero">
        <div className="lp-hero-split">
          <div className="lp-hero-copy">
            <p className="lp-hero-kicker">
              <span className="lp-k-ico" aria-hidden>
                <Check />
              </span>
              <b>Free</b>
              <span className="lp-sep" aria-hidden />
              No account needed
            </p>
            <h1 className="lp-h1">Sign any PDF in your browser</h1>
            <p className="lp-lede">
              No printing, no scanning. <b>Open your PDF, add your signature, and download it signed.</b>
            </p>
            <div className="lp-hero-cta">
              <button type="button" className="lp-btn lp-btn-primary lp-btn-lg" disabled={busy} onClick={choose}>
                Sign a PDF now
              </button>
              <Link className="lp-btn lp-btn-lg" to="/envelopes/new">
                Send for signature
              </Link>
            </div>
            <div className="lp-hero-drop" ref={zone}>
              <Dropzone
                variant="compact"
                className="qs-quick-dropzone"
                disabled={busy}
                onFiles={(files) => files[0] && onFile(files[0])}
                title={busy ? 'Opening…' : phone ? 'Choose a PDF' : 'Drop a PDF here'}
                hint={phone ? 'It opens right here on your phone' : 'Your document never leaves this device'}
              />
            </div>
          </div>
          <div className="lp-hero-field lp-field lp-field-blue lp-field-center">
            <HeroProductCard />
          </div>
        </div>
      </div>
    </main>
  )
})
