import { PLANS } from '@quillsign/core/plans'
import { ArrowRight } from 'lucide-react'
import { LinkButton } from '../../../ui'
import { CLOUD_PLANS, ENTERPRISE_FROM_USD, monthlyPrice, usd } from '../pricing/catalog'

const short: Record<(typeof CLOUD_PLANS)[number], string> = {
  free: 'For occasional senders',
  pro: 'For freelancers and solo businesses',
  team: 'For teams, per user',
  enterprise: 'For regulated organisations',
}

export function PricingTeaser() {
  return (
    <section className="qs-lp-section qs-teaser" aria-labelledby="teaser-title">
      <div className="qs-lp-head qs-lp-head--split">
        <div>
          <p className="qs-eyebrow">Pricing</p>
          <h2 id="teaser-title" className="qs-lp-title">
            Quick Sign is free forever.
          </h2>
          <p className="qs-lp-lede">
            Plans only apply when you send documents to other people, and the people who sign never pay.
          </p>
        </div>
        <LinkButton to="/pricing" variant="secondary" trailingIcon={<ArrowRight size={16} aria-hidden />}>
          Compare plans
        </LinkButton>
      </div>
      <ul className="qs-teaser-plans">
        {CLOUD_PLANS.map((id) => {
          const price = monthlyPrice(id)
          return (
            <li key={id}>
              <span className="qs-teaser-name">{PLANS[id].name}</span>
              <span className="qs-teaser-price">
                {price === null ? 'Custom' : usd(price)}
                {!!price && <small>/month</small>}
              </span>
              <span className="qs-teaser-who">
                {price === null ? `From ${usd(ENTERPRISE_FROM_USD)} a month` : short[id]}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
