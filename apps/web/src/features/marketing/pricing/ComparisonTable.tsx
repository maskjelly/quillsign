import { Check, Minus } from 'lucide-react'
import { PLANS } from '@quillsign/core/plans'
import { CLOUD_PLANS, comparison, type Cell, type CloudPlanId, type CompareGroup } from './catalog'

/** Full plan comparison: a table on wide screens, one collapsible list per plan below 760px. */
export function ComparisonTable() {
  const groups = comparison()
  return (
    <>
      <div className="qs-compare-wide">
        <table className="qs-compare">
          <caption className="qs-visually-hidden">Features included in each Quillsign Cloud plan</caption>
          <thead>
            <tr>
              <th scope="col">
                <span className="qs-visually-hidden">Feature</span>
              </th>
              {CLOUD_PLANS.map((id) => (
                <th scope="col" key={id}>
                  {PLANS[id].name}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.title}>
              <tr className="qs-compare-group">
                <th scope="colgroup" colSpan={CLOUD_PLANS.length + 1}>
                  {g.title}
                </th>
              </tr>
              {g.rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">
                    <span>{row.label}</span>
                    {row.openSource && <OpenSourceTag />}
                  </th>
                  {CLOUD_PLANS.map((id) => (
                    <td key={id}>
                      <CellValue value={row.values[id]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <div className="qs-compare-narrow">
        {CLOUD_PLANS.map((id, i) => (
          <PlanAccordion key={id} id={id} groups={groups} open={i === 0} />
        ))}
      </div>
    </>
  )
}

function PlanAccordion({ id, groups, open }: { id: CloudPlanId; groups: CompareGroup[]; open: boolean }) {
  return (
    <details className="qs-compare-plan" open={open}>
      <summary>{PLANS[id].name}</summary>
      {groups.map((g) => (
        <section key={g.title}>
          <h4>{g.title}</h4>
          <dl>
            {g.rows.map((row) => (
              <div key={row.label}>
                <dt>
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
    </details>
  )
}

function CellValue({ value }: { value: Cell }) {
  if (value === true)
    return (
      <span className="qs-cell-yes">
        <Check size={16} aria-hidden />
        <span className="qs-visually-hidden">Included</span>
      </span>
    )
  if (value === false)
    return (
      <span className="qs-cell-no">
        <Minus size={16} aria-hidden />
        <span className="qs-visually-hidden">Not included</span>
      </span>
    )
  return <span className="qs-cell-text">{value}</span>
}

function OpenSourceTag() {
  return (
    <span className="qs-oss-tag" title="Part of the open-source Community edition">
      Open source
    </span>
  )
}
