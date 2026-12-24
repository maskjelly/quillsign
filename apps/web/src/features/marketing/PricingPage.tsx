import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { SegmentedControl } from '../../ui'
import { ANNUAL_FREE_MONTHS, type Billing } from './pricing/catalog'
import { ComparisonTable } from './pricing/ComparisonTable'
import { Faq } from './pricing/Faq'
import { PlanCards } from './pricing/PlanCards'
import { SelfHostBand } from './pricing/SelfHostBand'
import { SiteFooter } from './SiteFooter'
import { useDocumentTitle } from './useDocumentTitle'
import './marketing.css'

// /pricing (DESIGN.md §5.2). Plans, limits and feature flags come from @quillsign/core/plans.
export default function PricingPage() {
  const [billing, setBilling] = useState<Billing>('monthly')
  useScrollToHash()
  useDocumentTitle('Pricing · Quillsign')

  return (
    <>
      <main className="qs-marketing qs-pricing">
        <header className="qs-pricing-hero">
          <h1>
            Simple pricing. <em>Signing is never the paywall.</em>
          </h1>
          <p className="qs-lede">
            Quick Sign is free forever, for everyone, with no account. Plans are for sending documents to other people.
          </p>
          <SegmentedControl
            label="Billing period"
            value={billing}
            onChange={(v) => setBilling(v as Billing)}
            options={[
              { value: 'monthly', label: 'Monthly' },
              { value: 'annual', label: `Annual · ${ANNUAL_FREE_MONTHS} months free` },
            ]}
          />
        </header>

        <section aria-label="Quillsign Cloud plans">
          <PlanCards billing={billing} />
          <p className="qs-pricing-footnote">
            Prices in US dollars. Signers never pay and never need an account. An envelope counts when you send it.
          </p>
        </section>

        <div id="self-host">
          <SelfHostBand />
        </div>

        <section className="qs-section" aria-labelledby="compare-title">
          <h2 id="compare-title" className="qs-section-title">
            Compare plans
          </h2>
          <p className="qs-section-lede">
            Features tagged <span className="qs-oss-tag">Open source</span> are in the free Community edition, with no
            limits when you host it yourself.
          </p>
          <ComparisonTable />
        </section>

        <section className="qs-section" aria-labelledby="faq-title">
          <h2 id="faq-title" className="qs-section-title">
            Questions, answered
          </h2>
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

