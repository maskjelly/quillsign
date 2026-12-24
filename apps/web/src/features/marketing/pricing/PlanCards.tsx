import {
  AppWindow,
  Archive,
  BarChart3,
  Check,
  Code,
  FileSearch,
  Headphones,
  IdCard,
  KeyRound,
  LayoutTemplate,
  Globe,
  MessageSquare,
  Palette,
  Plug,
  ScrollText,
  Send,
  SendHorizontal,
  UsersRound,
  Users,
  Webhook,
  Brush,
  type LucideIcon,
} from 'lucide-react'
import type { CSSProperties } from 'react'
import { LinkButton } from '../../../ui'
import { planCards, type Billing, type PlanCard } from './catalog'
import { PLAN_BAR, planCta, priceView } from './planDisplay'

/** A small icon per feature line, matched on the copy (the copy itself comes from catalog.ts). */
const ICONS: [RegExp, LucideIcon][] = [
  [/signers/i, Users],
  [/shared envelopes|teams/i, UsersRound],
  [/template/i, LayoutTemplate],
  [/certificate|audit trail/i, ScrollText],
  [/^API|API limits/i, Code],
  [/kept|retention|legal hold/i, Archive],
  [/logo|color/i, Palette],
  [/webhook/i, Webhook],
  [/support/i, Headphones],
  [/bulk/i, SendHorizontal],
  [/embedded/i, AppWindow],
  [/integrations/i, Plug],
  [/analytics/i, BarChart3],
  [/SMS/i, MessageSquare],
  [/sign-on|SCIM/i, KeyRound],
  [/white-label/i, Brush],
  [/audit log/i, FileSearch],
  [/identity/i, IdCard],
  [/residency/i, Globe],
]
const iconFor = (text: string) => ICONS.find(([re]) => re.test(text))?.[1] ?? Check

/** The envelope allowance is the card's quota line; the rest of the bullets are the feature list. */
const isQuota = (text: string) => /envelopes/i.test(text)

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
  const quota = plan.bullets.find(isQuota)
  const features = plan.bullets.filter((b) => b !== quota)
  return (
    <li
      aria-labelledby={titleId}
      className={plan.featured ? 'qs-pr-plan is-featured' : 'qs-pr-plan'}
      style={{ '--pr-bar': PLAN_BAR[plan.id] } as CSSProperties}
    >
      <div className="qs-pr-plan-top" aria-hidden>
        <span className="qs-pr-plan-bar" />
      </div>

      <div className="qs-pr-plan-main">
        <div className="qs-pr-plan-head">
          <h3 id={titleId}>{plan.name}</h3>
          {plan.featured && <span className="qs-pr-plan-tag">Most popular</span>}
        </div>

        <div className="qs-pr-plan-price">
          <p className="qs-pr-plan-figure">
            <span className="qs-pr-plan-amount">{price.amount}</span>
            {price.unit && <span className="qs-pr-plan-unit">{price.unit}</span>}
          </p>
          <p className="qs-pr-plan-note" aria-live="polite">
            {price.note}
          </p>
        </div>

        <p className="qs-pr-plan-audience">{plan.audience}</p>

        {quota && (
          <p className="qs-pr-plan-quota">
            <Send size={16} strokeWidth={1.5} aria-hidden />
            <span>{quota}</span>
          </p>
        )}

        {cta.href !== undefined ? (
          <LinkButton href={cta.href} variant={variant} size="lg" block>
            {cta.label}
          </LinkButton>
        ) : (
          <LinkButton to={cta.to} variant={variant} size="lg" block>
            {cta.label}
          </LinkButton>
        )}
      </div>

      <div className="qs-pr-plan-body">
        <p className="qs-pr-plan-lead">{plan.lead ?? 'Includes'}</p>
        <ul className="qs-pr-plan-list">
          {features.map((b) => {
            const Icon = iconFor(b)
            return (
              <li key={b}>
                <Icon size={15} strokeWidth={1.5} aria-hidden />
                <span>{b}</span>
              </li>
            )
          })}
        </ul>
      </div>
    </li>
  )
}
