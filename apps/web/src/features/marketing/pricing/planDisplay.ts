import { SALES_URL } from '../links'
import { ANNUAL_FREE_MONTHS, displayPrice, ENTERPRISE_FROM_USD, monthlyPrice, usd, type Billing, type CloudPlanId } from './catalog'

// Presentation helpers shared by the plan cards and the comparison table header. Every number comes
// from catalog.ts (and so from @quillsign/core/plans); nothing here is a price.

/** Whole-percent saving of annual over monthly billing ("Save 17%"). */
export const ANNUAL_SAVING_PERCENT = Math.round((ANNUAL_FREE_MONTHS / 12) * 100)

export interface PriceView {
  /** Big number: "$12", "$0" or "Custom". */
  amount: string
  /** Unit after the number: "/month", "/user/month", or empty. */
  unit: string
  /** One muted line under the price that explains how it is billed. */
  note: string
}

export function priceView(id: CloudPlanId, billing: Billing): PriceView {
  const price = displayPrice(id, billing)
  const list = monthlyPrice(id)
  if (price === null) {
    return { amount: 'Custom', unit: '', note: `From ${usd(ENTERPRISE_FROM_USD)} a month, billed yearly` }
  }
  if (price === 0) return { amount: usd(0), unit: '', note: 'Free forever, no card needed' }
  const perUser = id === 'team'
  const unit = perUser ? '/user/month' : '/month'
  if (billing === 'monthly' || list === null) {
    return { amount: usd(price), unit, note: perUser ? 'Billed monthly, per user' : 'Billed monthly' }
  }
  const yearly = list * (12 - ANNUAL_FREE_MONTHS)
  const saved = list * ANNUAL_FREE_MONTHS
  return {
    amount: usd(price),
    unit,
    note: `${usd(yearly)}${perUser ? ' per user' : ''} billed yearly, save ${usd(saved)}`,
  }
}

export type PlanCta = { label: string; to: string; href?: never } | { label: string; href: string; to?: never }

const CTAS: Record<Exclude<CloudPlanId, 'enterprise'>, PlanCta> = {
  free: { label: 'Start free', to: '/signup' },
  pro: { label: 'Start Pro', to: '/signup?plan=pro' },
  team: { label: 'Start Team', to: '/signup?plan=team' },
}

/** Where each plan's button goes. Enterprise goes to sales when this deployment configures it. */
export function planCta(id: CloudPlanId): PlanCta {
  if (id !== 'enterprise') return CTAS[id]
  return SALES_URL ? { label: 'Talk to sales', href: SALES_URL } : { label: 'Get started', to: '/signup?plan=enterprise' }
}

/** The coloured bar on top of each tier and comparison column (D system: one field colour per plan). */
export const PLAN_BAR: Record<CloudPlanId, string> = {
  free: 'var(--qs-field-blue, #2c41b3)',
  pro: 'var(--qs-field-magenta, #b0067e)',
  team: 'var(--qs-field-green, #224f2e)',
  enterprise: 'var(--qs-field-orange, #c24722)',
}
