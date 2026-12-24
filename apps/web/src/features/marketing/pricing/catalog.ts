import { ANNUAL_FREE_MONTHS, COMMERCIAL_FEATURES, PLANS, SELF_HOST_LICENSE, type FeatureKey, type LimitKey, type PlanId } from '@quillsign/core/plans'

// Pricing page model. Every number here is read from the core plan catalog (PLANS and its pricing
// constants), so the page and the entitlement checks can never disagree.
export { ANNUAL_FREE_MONTHS, SELF_HOST_LICENSE }
export const TEAM_MIN_SEATS = PLANS.team.minSeats ?? 1
export const ENTERPRISE_FROM_USD = PLANS.enterprise.fromMonthlyUsd ?? 0

export type CloudPlanId = Exclude<PlanId, 'community'>
export const CLOUD_PLANS: CloudPlanId[] = ['free', 'pro', 'team', 'enterprise']
export type Billing = 'monthly' | 'annual'

/** Monthly list price in USD (per user for Team); null for custom-quoted plans. */
export function monthlyPrice(id: CloudPlanId): number | null {
  return PLANS[id].priceMonthlyUsd
}

/** Per-month price shown for the chosen billing period (annual = 12 months for the price of 10). */
export function displayPrice(id: CloudPlanId, billing: Billing): number | null {
  const p = monthlyPrice(id)
  if (p === null || billing === 'monthly' || p === 0) return p
  return Math.round(((p * (12 - ANNUAL_FREE_MONTHS)) / 12) * 100) / 100
}

export const usd = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

const num = (n: number) => n.toLocaleString('en-US')
const limit = (id: PlanId, key: LimitKey) => PLANS[id].limits[key]
const has = (id: PlanId, key: FeatureKey) => PLANS[id].features[key]

export interface PlanCard {
  id: CloudPlanId
  name: string
  audience: string
  unit: string
  cta: { label: string; to: string }
  featured: boolean
  lead: string | null
  bullets: string[]
}

const envelopes = (id: CloudPlanId) => {
  const n = limit(id, 'envelopes_per_month')
  if (n === null) return 'Unlimited envelopes (fair use)'
  return id === 'team' ? `${num(n)} envelopes per user a month, pooled` : `${num(n)} envelopes a month`
}
const signers = (id: CloudPlanId) => {
  const n = limit(id, 'signers_per_envelope')
  return n === null ? 'Unlimited signers per envelope' : `Up to ${num(n)} signers per envelope`
}
const api = (id: CloudPlanId) => {
  const n = limit(id, 'api_requests_per_day')
  return n === null ? 'Custom API limits' : `API: ${num(n)} requests a day`
}

export function planCards(): PlanCard[] {
  const templates = limit('free', 'templates')
  const freeRetention = limit('free', 'retention_days')
  return [
    {
      id: 'free',
      name: PLANS.free.name,
      audience: 'For occasional senders',
      unit: '',
      cta: { label: 'Start free', to: '/signup' },
      featured: false,
      lead: null,
      bullets: [
        envelopes('free'),
        signers('free'),
        templates === null ? 'Unlimited templates' : `${templates} templates`,
        'Certificate and audit trail on every envelope',
        api('free'),
        freeRetention ? `Documents kept ${freeRetention >= 365 ? 'for 1 year' : `${freeRetention} days`} after completion` : 'Unlimited retention',
      ],
    },
    {
      id: 'pro',
      name: PLANS.pro.name,
      audience: 'For freelancers and solo professionals',
      unit: '/month',
      cta: { label: 'Start Pro', to: '/signup?plan=pro' },
      featured: true,
      lead: 'Everything in Free, plus',
      bullets: [
        envelopes('pro'),
        signers('pro'),
        'Unlimited templates',
        has('pro', 'branding') ? 'Your logo and color on signing pages and emails' : '',
        has('pro', 'webhooks') ? 'Webhooks' : '',
        api('pro'),
        'Documents kept for as long as you need them',
        'Email support',
      ].filter(Boolean),
    },
    {
      id: 'team',
      name: PLANS.team.name,
      audience: `For teams and small businesses, from ${TEAM_MIN_SEATS} users`,
      unit: '/user/month',
      cta: { label: 'Start Team', to: '/signup?plan=team' },
      featured: false,
      lead: 'Everything in Pro, plus',
      bullets: [
        envelopes('team'),
        signers('team'),
        'Shared envelopes, teams and roles',
        'Shared template library',
        'Bulk send from a spreadsheet',
        'Embedded signing in your own app',
        'Drive, Dropbox and Slack integrations',
        'Turnaround and completion analytics',
        'SMS verification codes (50 per user a month)',
      ],
    },
    {
      id: 'enterprise',
      name: PLANS.enterprise.name,
      audience: 'For regulated and larger organizations',
      unit: '',
      cta: { label: 'Talk to us', to: '' },
      featured: false,
      lead: 'Everything in Team, plus',
      bullets: [
        envelopes('enterprise'),
        'Single sign-on (SAML, OIDC) and SCIM',
        'Full white-label: your domain, your sender',
        'Organization audit log with SIEM export',
        'Retention policies and legal hold',
        'Identity document verification',
        'Data residency options',
        'Dedicated support with an SLA',
      ],
    },
  ]
}

// ---- Comparison table -------------------------------------------------------------------------

export type Cell = boolean | string
export interface CompareRow {
  label: string
  /** Part of the AGPL Community edition (self-hosted instances get it with no quotas). */
  openSource: boolean
  values: Record<CloudPlanId, Cell>
}
export interface CompareGroup {
  title: string
  rows: CompareRow[]
}

const all = (v: Cell): Record<CloudPlanId, Cell> => ({ free: v, pro: v, team: v, enterprise: v })
const perPlan = (f: (id: CloudPlanId) => Cell) =>
  Object.fromEntries(CLOUD_PLANS.map((id) => [id, f(id)])) as Record<CloudPlanId, Cell>
const unlimited = (key: LimitKey, fmt: (n: number) => string = num) =>
  perPlan((id) => {
    const n = limit(id, key)
    return n === null ? 'Unlimited' : fmt(n)
  })
/** A row driven by a plan feature flag; `extra` gives a text value for plans that have it. */
const feature = (label: string, key: FeatureKey, extra: Partial<Record<CloudPlanId, string>> = {}): CompareRow => ({
  label,
  openSource: !COMMERCIAL_FEATURES.includes(key),
  values: perPlan((id) => (has(id, key) ? (extra[id] ?? true) : false)),
})
const oss = (label: string, values: Record<CloudPlanId, Cell> = all(true)): CompareRow => ({ label, openSource: true, values })

export function comparison(): CompareGroup[] {
  return [
    {
      title: 'Sending',
      rows: [
        oss('Envelopes sent per month', perPlan((id) => {
          const n = limit(id, 'envelopes_per_month')
          return n === null ? 'Unlimited' : id === 'team' ? `${num(n)} per user, pooled` : num(n)
        })),
        oss('Signers per envelope', unlimited('signers_per_envelope')),
        oss('Signing order: one after another or all at once'),
        oss('Recipients who get a copy (CC)'),
        oss('Reminders and expiry dates'),
        oss('Templates with signer roles', perPlan((id) => {
          const n = limit(id, 'templates')
          return n === null ? (has(id, 'shared_templates') ? 'Unlimited, shared' : 'Unlimited') : String(n)
        })),
        feature('Bulk send', 'bulk_send', { team: 'Up to 500 per batch' }),
      ],
    },
    {
      title: 'Signing',
      rows: [
        oss('Quick Sign: sign a PDF yourself, nothing uploaded', all('Unlimited')),
        oss('All field types: signature, initials, name, email, date, text, checkbox'),
        oss('Signers need no account and pay nothing'),
        oss('Guided signing on phones and desktops'),
        oss('Access codes for recipients'),
        feature('SMS verification codes', 'sms_verification', { team: '50 per user a month', enterprise: 'Included volume' }),
        feature('Identity document verification', 'id_verification', { enterprise: 'Per check' }),
      ],
    },
    {
      title: 'Evidence',
      rows: [
        oss('Consent to sign electronically, recorded'),
        oss('Certificate of completion'),
        oss('Hash-chained audit trail'),
        oss('Public verify page for completed documents'),
        oss('Document retention', perPlan((id) => {
          const n = limit(id, 'retention_days')
          if (n !== null) return n >= 365 ? '1 year after completion' : `${n} days`
          return id === 'enterprise' ? 'Custom policies' : 'Unlimited'
        })),
        feature('Retention policies and legal hold', 'legal_hold'),
        feature('Advanced and qualified signatures (eIDAS)', 'advanced_signatures'),
      ],
    },
    {
      title: 'Teams',
      rows: [
        feature('Teams, roles and shared envelopes', 'teams'),
        feature('Shared template library', 'shared_templates'),
        feature('Analytics', 'analytics'),
      ],
    },
    {
      title: 'Branding',
      rows: [
        feature('Your logo and color on signing pages and emails', 'branding'),
        feature('White-label: custom domain and email sender, no Quillsign marks', 'white_label'),
      ],
    },
    {
      title: 'Developers',
      rows: [
        oss('REST API with personal keys', unlimited('api_requests_per_day', (n) => `${num(n)} a day`)),
        feature('Webhooks', 'webhooks'),
        feature('Embedded signing', 'embedded_signing'),
        feature('Integrations: Google Drive, Dropbox, OneDrive, Slack', 'integrations'),
      ],
    },
    {
      title: 'Security and compliance',
      rows: [
        feature('Single sign-on (SAML, OIDC)', 'sso'),
        feature('SCIM user provisioning', 'scim'),
        feature('Organization audit log and SIEM export', 'org_audit_log'),
        { label: 'Data residency', openSource: false, values: { free: false, pro: false, team: false, enterprise: true } },
      ],
    },
    {
      title: 'Support',
      rows: [
        {
          label: 'Support',
          openSource: false,
          values: { free: 'Community forum', pro: 'Email', team: 'Email, 1 business day', enterprise: 'Dedicated, with SLA' },
        },
      ],
    },
  ]
}
