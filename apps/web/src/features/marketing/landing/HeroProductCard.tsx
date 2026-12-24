import { Calendar, ChevronRight, PenLine, ShieldCheck, Signature, Type } from 'lucide-react'
import { Cursor, SignatureInk } from './LandingArt'

const HERO_INK =
  'M4 30C9 14 13 6 16 8s-2 22 2 22 7-18 11-18-1 14 4 14 6-10 9-10 0 8 4 8 5-12 9-12-3 13 3 13c4 0 6-5 10-5s4 4 8 4 8-6 14-6c5 0 9 2 22 0'

const Bars = ({ w }: { w: (number | 'h')[] }) => (
  <>
    {w.map((x, i) =>
      x === 'h' ? <div key={i} className="lp-bar lp-w30" style={{ background: '#e0e0e4' }} /> : <div key={i} className={x === 100 ? 'lp-bar' : `lp-bar lp-w${x}`} />,
    )}
  </>
)

/** Decorative Quick Sign product card shown on the blue field in the landing hero. */
export function HeroProductCard() {
  return (
    <div className="lp-ui-card lp-qs-card" aria-hidden>
      <div className="lp-crumb">
        <span className="lp-c1">Quick Sign</span>
        <ChevronRight />
        <span>Consulting Agreement.pdf</span>
      </div>
      <div className="lp-tool-chips">
        <span className="lp-chip lp-on"><Signature />Signature</span>
        <span className="lp-chip"><PenLine />Initials</span>
        <span className="lp-chip"><Type />Text</span>
        <span className="lp-chip"><Calendar />Date</span>
      </div>
      <div className="lp-paper">
        <div className="lp-page lp-tall">
          <div className="lp-pt">Consulting Agreement</div>
          <Bars w={[90, 100, 80, 60]} />
          <div style={{ height: 8 }} />
          <Bars w={['h', 100, 90, 70]} />
          <div style={{ height: 8 }} />
          <Bars w={['h', 80, 45]} />
          <div style={{ height: 8 }} />
          <Bars w={['h', 100, 90, 100, 60]} />
          <div className="lp-sig-row">
            <div className="lp-sig-slot">
              <div className="lp-placed">
                <span className="lp-tag">You</span>
                <SignatureInk className="lp-ink" viewBox="0 0 120 38" d={HERO_INK} />
                <span className="lp-h" style={{ left: -4, top: -4 }} />
                <span className="lp-h" style={{ right: -4, top: -4 }} />
                <span className="lp-h" style={{ left: -4, bottom: -4 }} />
                <span className="lp-h" style={{ right: -4, bottom: -4 }} />
              </div>
              <small>Client signature</small>
            </div>
            <div className="lp-sig-slot">
              <span className="lp-date-slot">25 Dec 2026</span>
              <small>Date</small>
            </div>
          </div>
          <div style={{ height: 14 }} />
        </div>
      </div>
      <div className="lp-qs-foot">
        <span className="lp-meta"><ShieldCheck />Stays on this device</span>
        <span className="lp-btn lp-btn-primary" style={{ height: 36, fontSize: 14 }}>Download signed PDF</span>
      </div>
      <Cursor style={{ right: 20, bottom: -12 }} />
    </div>
  )
}
