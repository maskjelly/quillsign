import { FileCheck2, Scale, UserCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { SegmentedControl } from '../../ui'
import { type Billing } from './pricing/catalog'
import { ComparisonTable, OpenSourceTag } from './pricing/ComparisonTable'
import { Faq } from './pricing/Faq'
import { PlanCards } from './pricing/PlanCards'
import { ANNUAL_SAVING_PERCENT } from './pricing/planDisplay'
import { SelfHostBand } from './pricing/SelfHostBand'
import { SALES_URL } from './links'
import { SiteFooter } from './SiteFooter'
import { useDocumentTitle } from './useDocumentTitle'
import './marketing.css'
import './pricing/pricing.css'

const ASSURANCES = [
  { icon: UserCheck, text: 'Signers never pay and never need an account' },
  { icon: FileCheck2, text: 'Certificate and audit trail on every plan' },
  { icon: Scale, text: 'Open source under AGPL-3.0' },
]

// /pricing (DESIGN.md §5.2, §1.4). Plans, limits and feature flags come from @quillsign/core/plans.
export default function PricingPage() {
  const [billing, setBilling] = useState<Billing>('monthly')
  useScrollToHash()
  useDocumentTitle('Pricing · Quillsign')

  return (
    <>
      <main className="qs-marketing qs-pr">
        <header className="qs-pr-hero">
          <p className="qs-pr-eyebrow">Pricing</p>
          <h1>
            Simple pricing.
            <span className="qs-pr-hero-second">Signing is never the paywall.</span>
          </h1>
          <p className="qs-pr-hero-lede">
            Quick Sign is free forever, for everyone, with no account. Plans are for sending documents to other people.
          </p>
          <SegmentedControl
            label="Billing period"
            className="qs-pr-billing"
            value={billing}
            onChange={setBilling}
            options={[
              { value: 'monthly', label: 'Monthly' },
              {
                value: 'annual',
                label: (
                  <>
                    Annual <span className="qs-pr-save">Save {ANNUAL_SAVING_PERCENT}%</span>
                  </>
                ),
              },
            ]}
          />
        </header>

        <section className="qs-pr-plans-section" aria-label="Plans">
          <PlanCards billing={billing} />
          <ul className="qs-pr-assurances">
            {ASSURANCES.map(({ icon: Icon, text }) => (
              <li key={text}>
                <Icon size={16} aria-hidden />
                {text}
              </li>
            ))}
          </ul>
          <p className="qs-pr-footnote">Prices in US dollars. An envelope counts once, when you send it.</p>
        </section>

        <SelfHostBand />

        <section className="qs-pr-section" aria-labelledby="compare-title">
          <header className="qs-pr-section-head">
            <p className="qs-pr-eyebrow">Compare plans</p>
            <h2 id="compare-title">Everything in each plan</h2>
            <p className="qs-pr-section-lede">
              Features tagged <OpenSourceTag /> are in the free Community edition, with no limits when you host it
              yourself.
            </p>
          </header>
          <ComparisonTable billing={billing} />
        </section>

        <section className="qs-pr-section qs-pr-faq-section" aria-labelledby="faq-title">
          <header className="qs-pr-section-head">
            <p className="qs-pr-eyebrow">FAQ</p>
            <h2 id="faq-title">Questions, answered</h2>
            <p className="qs-pr-section-lede">
              {SALES_URL ? (
                <>
                  Something else? <a href={SALES_URL}>Talk to our team</a>.
                </>
              ) : (
                'Plans, limits, self-hosting and the legal side of electronic signatures.'
              )}
            </p>
          </header>
          <Faq />
        </section>
      </main>
      <SiteFooter />
    </>
  )
}

function useScrollToHash() {
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start' })
  }, [hash])
}
