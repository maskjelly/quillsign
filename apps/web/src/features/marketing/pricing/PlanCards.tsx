import { Check } from 'lucide-react'
import { LinkButton } from '../../../ui'
import { planCards, type Billing, type PlanCard } from './catalog'
import { planCta, priceView } from './planDisplay'

export function PlanCards({ billing }: { billing: Billing }) {
  return (
    <ul className="qs-pr-plans" aria-label="Quillsign Cloud plans">
      {planCards().map((plan) => (
        <PlanCardView key={plan.id} plan={plan} billing={billing} />
      ))}
    </ul>
  )
}

function PlanCardView({ plan, billing }: { plan: PlanCard; billing: Billing }) {
  const price = priceView(plan.id, billing)
  const cta = planCta(plan.id)
  const titleId = `plan-${plan.id}`
  const variant = plan.featured ? 'primary' : 'secondary'
  return (
    <li aria-labelledby={titleId} className={plan.featured ? 'qs-pr-plan is-featured' : 'qs-pr-plan'}>
      <div className="qs-pr-plan-head">
        <h3 id={titleId}>{plan.name}</h3>
        {plan.featured && <span className="qs-pr-plan-tag">Most popular</span>}
      </div>
      <p className="qs-pr-plan-audience">{plan.audience}</p>

      <div className="qs-pr-plan-price">
        <p className="qs-pr-plan-figure">
          <span className="qs-pr-plan-amount">{price.amount}</span>
          {price.unit && <span className="qs-pr-plan-unit">{price.unit}</span>}
        </p>
        <p className="qs-pr-plan-note" aria-live="polite">
          {price.note}
        </p>
      </div>

      {cta.href !== undefined ? (
        <LinkButton href={cta.href} variant={variant} size="lg" block>
          {cta.label}
        </LinkButton>
      ) : (
        <LinkButton to={cta.to} variant={variant} size="lg" block>
          {cta.label}
        </LinkButton>
      )}

      <div className="qs-pr-plan-body">
        <p className="qs-pr-plan-lead">{plan.lead ?? 'Includes'}</p>
        <ul className="qs-pr-plan-list">
          {plan.bullets.map((b) => (
            <li key={b}>
              <Check size={16} strokeWidth={2} aria-hidden />
              <span>{b}</span>
            </li>
          ))}
        </ul>
      </div>
    </li>
  )
}
