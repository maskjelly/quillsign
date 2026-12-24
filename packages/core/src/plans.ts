// Plan catalog (decisions product:plans, product:entitlement-keys; docs/ARCHITECTURE.md §9.1).
// Plans are code, not rows. Owner: core (task #1). Prices are list prices for display (no billing in v1);
// the numeric fields are the source of truth, priceLabel is the short human form of the same price.

export type PlanId = 'community' | 'free' | 'pro' | 'team' | 'enterprise'

export const FEATURE_KEYS = [
  'teams', 'shared_templates', 'bulk_send', 'branding', 'white_label', 'embedded_signing',
  'sso', 'scim', 'org_audit_log', 'retention_policies', 'legal_hold', 'sms_verification',
  'id_verification', 'integrations', 'analytics', 'advanced_signatures', 'webhooks',
] as const
export type FeatureKey = (typeof FEATURE_KEYS)[number]

export const LIMIT_KEYS = [
  'envelopes_per_month', 'signers_per_envelope', 'templates', 'api_requests_per_day', 'retention_days',
] as const
export type LimitKey = (typeof LIMIT_KEYS)[number]

export interface PlanDef {
  id: PlanId
  name: string
  priceLabel: string
  /** Monthly list price in USD (per user for seat-based plans); 0 = free, null = custom quote. */
  priceMonthlyUsd: number | null
  /** Minimum billable seats for seat-based plans (Team). */
  minSeats?: number
  /** Starting monthly price in USD for custom-quoted plans (Enterprise). */
  fromMonthlyUsd?: number
  features: Record<FeatureKey, boolean>
  /** null = unlimited. Team's envelopes_per_month is per seat, pooled across the workspace. */
  limits: Record<LimitKey, number | null>
}

/** Everything in ee/ (commercial). Webhooks are community code, gated on cloud only by plan. */
export const COMMERCIAL_FEATURES: FeatureKey[] = FEATURE_KEYS.filter((k) => k !== 'webhooks')

const features = (enabled: FeatureKey[]): Record<FeatureKey, boolean> =>
  Object.fromEntries(FEATURE_KEYS.map((k) => [k, enabled.includes(k)])) as Record<FeatureKey, boolean>

const PRO: FeatureKey[] = ['branding', 'webhooks']
const TEAM: FeatureKey[] = [
  ...PRO, 'teams', 'shared_templates', 'bulk_send', 'embedded_signing', 'integrations', 'analytics', 'sms_verification',
]

export const PLANS: Record<PlanId, PlanDef> = {
  community: {
    id: 'community',
    name: 'Community',
    priceLabel: 'Free, self-hosted',
    priceMonthlyUsd: 0,
    features: features(['webhooks']),
    limits: { envelopes_per_month: null, signers_per_envelope: null, templates: null, api_requests_per_day: null, retention_days: null },
  },
  free: {
    id: 'free',
    name: 'Free',
    priceLabel: '$0',
    priceMonthlyUsd: 0,
    features: features([]),
    limits: { envelopes_per_month: 10, signers_per_envelope: 10, templates: 3, api_requests_per_day: 100, retention_days: 365 },
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceLabel: '$12 per month',
    priceMonthlyUsd: 12,
    features: features(PRO),
    limits: { envelopes_per_month: 200, signers_per_envelope: 50, templates: null, api_requests_per_day: 10_000, retention_days: null },
  },
  team: {
    id: 'team',
    name: 'Team',
    priceLabel: '$25 per user per month',
    priceMonthlyUsd: 25,
    minSeats: 2,
    features: features(TEAM),
    limits: { envelopes_per_month: 500, signers_per_envelope: 100, templates: null, api_requests_per_day: 50_000, retention_days: null },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    priceLabel: 'Custom',
    priceMonthlyUsd: null,
    fromMonthlyUsd: 1000,
    features: features([...FEATURE_KEYS]),
    limits: { envelopes_per_month: null, signers_per_envelope: null, templates: null, api_requests_per_day: null, retention_days: null },
  },
}

/** Annual cloud billing: 12 months for the price of 12 - ANNUAL_FREE_MONTHS. */
export const ANNUAL_FREE_MONTHS = 2

/** Self-hosted Enterprise license (decision product:plans): per user per month, billed annually, minimum seats. */
export const SELF_HOST_LICENSE = { fromPerUserMonthlyUsd: 20, minSeats: 25, billing: 'annual' } as const

/** Cloud upgrade path order, cheapest first. */
export const CLOUD_PLAN_ORDER: PlanId[] = ['free', 'pro', 'team', 'enterprise']

/** The cheapest cloud plan that includes `feature` (for upgrade hints). */
export function lowestPlanWith(feature: FeatureKey): PlanId {
  return CLOUD_PLAN_ORDER.find((id) => PLANS[id].features[feature]) ?? 'enterprise'
}
