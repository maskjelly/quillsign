import {
  FEATURE_KEYS,
  LIMIT_KEYS,
  PLANS,
  lowestPlanWith,
  newId,
  type Entitlements,
  type FeatureKey,
  type LimitKey,
  type PlanId,
} from '@quillsign/core'
import { and, count, eq, gte, isNotNull, lt } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { AppError } from '../../platform/errors'
import type { ResolvedPlan } from '../../platform/hooks'
import { envelopes } from '../envelopes/schema'
import { entitlementOverrides, subscriptions } from './schema'

// Entitlements service (docs/ARCHITECTURE.md §9.2, task #9). Community code asks this module
// "is feature X on / what is limit Y" and never imports ee/. The plan comes from
// deps.hooks.entitlementProvider (community default in provider.ts, the ee plugin may replace it),
// then entitlement_overrides rows are applied on top.

export type UsageKey = 'envelopes_per_month' | 'templates'

export interface WorkspaceEntitlements {
  workspaceId: string
  plan: PlanId
  resolved: ResolvedPlan
  features: Record<FeatureKey, boolean>
  limits: Record<LimitKey, number | null>
  has(feature: FeatureKey): boolean
  /** null = unlimited. */
  limit(key: LimitKey): number | null
  /** Current consumption of a counted limit (computed, not stored). */
  usage(key: UsageKey): Promise<number>
}

type DepsLike = Pick<Deps, 'db' | 'hooks' | 'clock'>

/** First instant of the current UTC month and of the next one. */
export function utcMonthWindow(now: Date): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  return { start, end }
}

/** Envelopes of the workspace sent in the current UTC month (product:plans: an envelope counts when SENT). */
export async function countEnvelopesSentThisMonth(deps: DepsLike, workspaceId: string): Promise<number> {
  const { start, end } = utcMonthWindow(deps.clock())
  const [row] = await deps.db
    .select({ n: count() })
    .from(envelopes)
    .where(
      and(eq(envelopes.workspaceId, workspaceId), isNotNull(envelopes.sentAt), gte(envelopes.sentAt, start), lt(envelopes.sentAt, end)),
    )
  return row?.n ?? 0
}

/**
 * Templates do not exist yet (task #23). Until they do, usage is 0; the templates owner registers a
 * counter here with setTemplateCounter() so this module does not reach into their tables.
 */
let templateCounter: (deps: DepsLike, workspaceId: string) => Promise<number> = async () => 0
export function setTemplateCounter(fn: (deps: DepsLike, workspaceId: string) => Promise<number>) {
  templateCounter = fn
}

function isFeatureKey(k: string): k is FeatureKey {
  return (FEATURE_KEYS as readonly string[]).includes(k)
}
function isLimitKey(k: string): k is LimitKey {
  return (LIMIT_KEYS as readonly string[]).includes(k)
}

/** Resolve plan + overrides for a workspace. Use entitlementsForRequest(c, …) inside handlers to cache per request. */
export async function entitlementsFor(deps: DepsLike, workspaceId: string): Promise<WorkspaceEntitlements> {
  const resolved = await deps.hooks.entitlementProvider.resolve(workspaceId)
  const def = PLANS[resolved.plan] ?? PLANS.community
  const features = { ...def.features }
  const limits = { ...def.limits }

  // License-scoped feature sets (ee) and similar provider adjustments.
  if (resolved.features) for (const [k, v] of Object.entries(resolved.features)) if (isFeatureKey(k) && typeof v === 'boolean') features[k] = v

  // Team: envelopes_per_month is per seat, pooled across the workspace (product:plans; min 2 seats).
  if (resolved.plan === 'team' && limits.envelopes_per_month !== null) {
    const seats = resolved.seats ?? (await subscriptionSeats(deps, workspaceId)) ?? 2
    limits.envelopes_per_month = limits.envelopes_per_month * Math.max(2, seats)
  }

  const overrides = await deps.db
    .select({ key: entitlementOverrides.key, value: entitlementOverrides.value })
    .from(entitlementOverrides)
    .where(eq(entitlementOverrides.workspaceId, workspaceId))
  for (const o of overrides) {
    if (isFeatureKey(o.key) && typeof o.value === 'boolean') features[o.key] = o.value
    else if (isLimitKey(o.key) && (o.value === null || (typeof o.value === 'number' && o.value >= 0))) limits[o.key] = o.value
  }

  return {
    workspaceId,
    plan: def.id,
    resolved,
    features,
    limits,
    has: (f) => features[f] === true,
    limit: (k) => limits[k],
    usage: (k) => (k === 'envelopes_per_month' ? countEnvelopesSentThisMonth(deps, workspaceId) : templateCounter(deps, workspaceId)),
  }
}

async function subscriptionSeats(deps: DepsLike, workspaceId: string): Promise<number | null> {
  const [row] = await deps.db
    .select({ seats: subscriptions.seats })
    .from(subscriptions)
    .where(eq(subscriptions.workspaceId, workspaceId))
    .limit(1)
  return row?.seats ?? null
}

/** The GET /api/entitlements body (§11 Entitlements). */
export async function toEntitlementsView(ent: WorkspaceEntitlements): Promise<Entitlements> {
  const [envelopesUsed, templatesUsed] = await Promise.all([ent.usage('envelopes_per_month'), ent.usage('templates')])
  const license = ent.resolved.license
  return {
    plan: { id: ent.plan, name: PLANS[ent.plan].name },
    source: ent.resolved.source,
    features: ent.features,
    limits: ent.limits,
    usage: { envelopes_per_month: envelopesUsed, templates: templatesUsed },
    license: license ? { licensee: license.licensee, expiresAt: license.expiresAt } : null,
    warning: ent.resolved.warning ?? null,
  }
}

// ---- gates ----

/** 402 feature_locked unless the workspace has `feature`. details: { feature, plan (current), requiredPlan }. */
export function assertFeature(ent: WorkspaceEntitlements, feature: FeatureKey): void {
  if (ent.has(feature)) return
  throw new AppError('feature_locked', featureLockedMessage(ent, feature), {
    feature,
    plan: ent.plan,
    requiredPlan: lowestPlanWith(feature),
  })
}

function featureLockedMessage(ent: WorkspaceEntitlements, feature: FeatureKey): string {
  const label = feature.replace(/_/g, ' ')
  if (ent.plan === 'community') return `The ${label} feature requires a Quillsign Enterprise license.`
  return `The ${label} feature is not included in the ${PLANS[ent.plan].name} plan. Upgrade to ${PLANS[lowestPlanWith(feature)].name} to use it.`
}

/**
 * 402 quota_exceeded when `used + adding` would exceed the limit. details: { key, limit, used }.
 * `used` defaults to the computed usage for counted limits; pass it for per-item limits (signers_per_envelope).
 */
export async function checkLimit(
  ent: WorkspaceEntitlements,
  key: LimitKey,
  opts: { adding?: number; used?: number } = {},
): Promise<void> {
  const limit = ent.limit(key)
  if (limit === null) return
  const adding = opts.adding ?? 1
  const used = opts.used ?? (key === 'envelopes_per_month' || key === 'templates' ? await ent.usage(key) : 0)
  if (used + adding <= limit) return
  throw new AppError('quota_exceeded', quotaMessage(ent, key, limit), { key, limit, used })
}

function quotaMessage(ent: WorkspaceEntitlements, key: LimitKey, limit: number): string {
  const plan = PLANS[ent.plan].name
  switch (key) {
    case 'envelopes_per_month':
      return `You have sent ${limit} envelopes this month, the ${plan} plan limit. This envelope is saved as a draft; upgrade or wait until next month to send it.`
    case 'signers_per_envelope':
      return `The ${plan} plan allows up to ${limit} signers per envelope.`
    case 'templates':
      return `The ${plan} plan includes ${limit} templates.`
    case 'api_requests_per_day':
      return `The ${plan} plan allows ${limit} API requests per day.`
    case 'retention_days':
      return `The ${plan} plan keeps documents for ${limit} days.`
  }
}

/**
 * Send-time checks for the envelopes module (product:plans soft limit; arch:state-machine).
 * Throws 402 quota_exceeded; the caller keeps the envelope as a draft. In-flight envelopes are never re-checked.
 */
export async function assertCanSend(deps: DepsLike, workspaceId: string, opts: { signerCount: number }): Promise<void> {
  const ent = await entitlementsFor(deps, workspaceId)
  await checkLimit(ent, 'signers_per_envelope', { used: 0, adding: opts.signerCount })
  await checkLimit(ent, 'envelopes_per_month')
}

// ---- subscriptions (cloud plan assignment; written by ee admin / billing) ----

export interface SubscriptionInput {
  plan: PlanId
  status?: 'active' | 'trialing' | 'past_due' | 'canceled'
  seats?: number | null
  currentPeriodEnd?: Date | null
  provider: 'manual' | 'stripe'
  providerRef?: string | null
}

/** Insert or update the workspace's single subscription row. */
export async function setSubscription(deps: Pick<Deps, 'db' | 'clock'>, workspaceId: string, input: SubscriptionInput): Promise<void> {
  const now = deps.clock()
  const values = {
    plan: input.plan,
    status: input.status ?? 'active',
    seats: input.seats ?? null,
    currentPeriodEnd: input.currentPeriodEnd ?? null,
    provider: input.provider,
    providerRef: input.providerRef ?? null,
    updatedAt: now,
  }
  await deps.db
    .insert(subscriptions)
    .values({ id: newId('sub'), workspaceId, createdAt: now, ...values })
    .onConflictDoUpdate({ target: subscriptions.workspaceId, set: values })
}

export async function getSubscription(deps: Pick<Deps, 'db'>, workspaceId: string) {
  const [row] = await deps.db.select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId)).limit(1)
  return row ?? null
}

/** Set or clear (value undefined) a per-workspace override (support/sales tooling, tests). */
export async function setOverride(
  deps: Pick<Deps, 'db' | 'clock'>,
  workspaceId: string,
  key: FeatureKey | LimitKey,
  value: boolean | number | null | undefined,
  note?: string,
): Promise<void> {
  if (value === undefined) {
    await deps.db.delete(entitlementOverrides).where(and(eq(entitlementOverrides.workspaceId, workspaceId), eq(entitlementOverrides.key, key)))
    return
  }
  await deps.db
    .insert(entitlementOverrides)
    .values({ workspaceId, key, value, note: note ?? null, createdAt: deps.clock() })
    .onConflictDoUpdate({ target: [entitlementOverrides.workspaceId, entitlementOverrides.key], set: { value, note: note ?? null } })
}
