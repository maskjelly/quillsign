import { PLANS } from '@quillsign/core/plans'
import { LinkButton } from '../../../ui'
import { CLOUD_PLANS, ENTERPRISE_FROM_USD, monthlyPrice, usd } from '../pricing/catalog'

const short: Record<(typeof CLOUD_PLANS)[number], string> = {
  free: 'Occasional senders',
  pro: 'Freelancers',
  team: 'Teams, per user',
  enterprise: 'Regulated orgs',
}

export function PricingTeaser() {
  return (
    <section className="qs-section qs-teaser" aria-labelledby="teaser-title">
      <div>
        <h2 id="teaser-title" className="qs-section-title">
          Quick Sign is free forever
        </h2>
        <p className="qs-section-lede">
          Plans only apply when you send documents to other people, and the people who sign never pay.
        </p>
        <LinkButton to="/pricing" variant="secondary">
          See pricing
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
