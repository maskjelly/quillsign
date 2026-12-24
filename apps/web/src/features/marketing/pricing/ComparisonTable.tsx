import { Check, ChevronDown, Minus } from 'lucide-react'
import { PLANS } from '@quillsign/core/plans'
import { LinkButton } from '../../../ui'
import { CLOUD_PLANS, comparison, planCards, type Billing, type Cell, type CloudPlanId, type CompareGroup } from './catalog'
import type { CSSProperties } from 'react'
import { PLAN_BAR, planCta, priceView } from './planDisplay'

const FEATURED = new Set(planCards().filter((p) => p.featured).map((p) => p.id))

/** Full plan comparison: a table with a sticky plan header on wide screens, one collapsible card per plan below 760px. */
export function ComparisonTable({ billing }: { billing: Billing }) {
  const groups = comparison()
  return (
    <>
      <div className="qs-pr-compare">
        <table className="qs-pr-compare-table">
          <caption className="qs-visually-hidden">Features included in each Quillsign Cloud plan</caption>
          <colgroup>
            <col className="qs-pr-compare-col-label" />
            {CLOUD_PLANS.map((id) => (
              <col key={id} className={FEATURED.has(id) ? 'is-featured' : undefined} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="qs-pr-compare-corner">
                <span className="qs-pr-compare-corner-title">Compare features</span>
                <span className="qs-pr-compare-corner-hint">Prices shown {billing === 'annual' ? 'billed yearly' : 'billed monthly'}</span>
              </th>
              {CLOUD_PLANS.map((id) => (
                <PlanHeader key={id} id={id} billing={billing} />
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.title}>
              <tr className="qs-pr-compare-group">
                <th scope="rowgroup">{g.title}</th>
                {CLOUD_PLANS.map((id) => (
                  <td key={id} aria-hidden className={FEATURED.has(id) ? 'is-featured' : undefined} />
                ))}
              </tr>
              {g.rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">
                    <span className="qs-pr-compare-label">
                      {row.label}
                      {row.openSource && <OpenSourceTag />}
                    </span>
                  </th>
                  {CLOUD_PLANS.map((id) => (
                    <td key={id} className={FEATURED.has(id) ? 'is-featured' : undefined}>
                      <CellValue value={row.values[id]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <div className="qs-pr-compare-narrow">
        {CLOUD_PLANS.map((id) => (
          <PlanAccordion key={id} id={id} groups={groups} billing={billing} />
        ))}
      </div>
    </>
  )
}

function PlanHeader({ id, billing }: { id: CloudPlanId; billing: Billing }) {
  const price = priceView(id, billing)
  const cta = planCta(id)
  const variant = FEATURED.has(id) ? 'primary' : 'secondary'
  return (
    <th
      scope="col"
      className={FEATURED.has(id) ? 'qs-pr-compare-plan is-featured' : 'qs-pr-compare-plan'}
      style={{ '--pr-bar': PLAN_BAR[id] } as CSSProperties}
    >
      <span className="qs-pr-compare-plan-bar" aria-hidden />
      <span className="qs-pr-compare-plan-name">{PLANS[id].name}</span>
      <span className="qs-pr-compare-plan-price">
        <span className="qs-pr-compare-plan-amount">{price.amount}</span>
        {price.unit && <span>{price.unit}</span>}
      </span>
      {cta.href !== undefined ? (
        <LinkButton href={cta.href} variant={variant} size="sm" block>
          {cta.label}
        </LinkButton>
      ) : (
        <LinkButton to={cta.to} variant={variant} size="sm" block>
          {cta.label}
        </LinkButton>
      )}
    </th>
  )
}

function PlanAccordion({ id, groups, billing }: { id: CloudPlanId; groups: CompareGroup[]; billing: Billing }) {
  const price = priceView(id, billing)
  return (
    <details className="qs-pr-compare-card" style={{ '--pr-bar': PLAN_BAR[id] } as CSSProperties}>
      <summary>
        <span className="qs-pr-compare-card-title">
          <span className="qs-pr-compare-card-name">{PLANS[id].name}</span>
          <span className="qs-pr-compare-card-price">
            {price.amount}
            {price.unit}
          </span>
        </span>
        <ChevronDown size={18} strokeWidth={1.5} aria-hidden className="qs-pr-chevron" />
      </summary>
      <div className="qs-pr-compare-card-body">
        {groups.map((g) => (
          <section key={g.title}>
            <h4>{g.title}</h4>
            <dl>
              {g.rows.map((row) => (
                <div key={row.label}>
                  <dt className="qs-pr-compare-label">
                    {row.label}
                    {row.openSource && <OpenSourceTag />}
                  </dt>
                  <dd>
                    <CellValue value={row.values[id]} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </details>
  )
}

function CellValue({ value }: { value: Cell }) {
  if (value === true)
    return (
      <span className="qs-pr-cell-yes">
        <Check size={16} strokeWidth={1.75} aria-hidden />
        <span className="qs-visually-hidden">Included</span>
      </span>
    )
  if (value === false)
    return (
      <span className="qs-pr-cell-no">
        <Minus size={16} strokeWidth={1.5} aria-hidden />
        <span className="qs-visually-hidden">Not included</span>
      </span>
    )
  return <span className="qs-pr-cell-text">{value}</span>
}

export function OpenSourceTag() {
  return (
    <span className="qs-pr-oss-tag" title="Part of the open-source Community edition">
      Open source
    </span>
  )
}
