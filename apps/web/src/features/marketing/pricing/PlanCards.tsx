import { Check } from 'lucide-react'
import { LinkButton } from '../../../ui'
import { SALES_URL } from '../links'
import { ANNUAL_FREE_MONTHS, displayPrice, ENTERPRISE_FROM_USD, monthlyPrice, planCards, usd, type Billing, type PlanCard } from './catalog'

export function PlanCards({ billing }: { billing: Billing }) {
  return (
    <div className="qs-plans" role="list">
      {planCards().map((plan) => (
        <PlanCardView key={plan.id} plan={plan} billing={billing} />
      ))}
    </div>
  )
}

function PlanCardView({ plan, billing }: { plan: PlanCard; billing: Billing }) {
  const price = displayPrice(plan.id, billing)
  const list = monthlyPrice(plan.id)
  const annualNote =
    price !== null && list !== null && list > 0 && billing === 'annual'
      ? `Billed yearly: ${usd(list * (12 - ANNUAL_FREE_MONTHS))}${plan.id === 'team' ? ' per user' : ''}`
      : null
  const titleId = `plan-${plan.id}`
  return (
    <article role="listitem" aria-labelledby={titleId} className={plan.featured ? 'qs-plan is-featured' : 'qs-plan'}>
      <header className="qs-plan-head">
        <h3 id={titleId}>{plan.name}</h3>
        {plan.featured && <span className="qs-plan-tag">Most popular</span>}
      </header>
      <p className="qs-plan-audience">{plan.audience}</p>
      <p className="qs-plan-price">
        {price === null ? (
          <>
            <span className="qs-plan-amount">Custom</span>
            <span className="qs-plan-unit">from {usd(ENTERPRISE_FROM_USD)} a month, billed yearly</span>
          </>
        ) : (
          <>
            <span className="qs-plan-amount">{usd(price)}</span>
            {plan.unit && <span className="qs-plan-unit">{plan.unit}</span>}
            {annualNote && <span className="qs-plan-note">{annualNote}</span>}
            {price === 0 && <span className="qs-plan-unit">forever</span>}
          </>
        )}
      </p>
      {plan.id === 'enterprise' ? (
        SALES_URL ? (
          <LinkButton href={SALES_URL} variant="secondary" size="lg" block>
            {plan.cta.label}
          </LinkButton>
        ) : (
          <LinkButton to="/signup?plan=enterprise" variant="secondary" size="lg" block>
            Get started
          </LinkButton>
        )
      ) : (
        <LinkButton to={plan.cta.to} variant={plan.featured ? 'primary' : 'secondary'} size="lg" block>
          {plan.cta.label}
        </LinkButton>
      )}
      {plan.lead && <p className="qs-plan-lead">{plan.lead}</p>}
      <ul className="qs-plan-list">
        {plan.bullets.map((b) => (
          <li key={b}>
            <Check size={16} aria-hidden />
            {b}
          </li>
        ))}
      </ul>
    </article>
  )
}
