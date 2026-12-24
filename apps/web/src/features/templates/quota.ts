import type { Entitlements } from '@quillsign/core'
import { PLANS, type PlanId } from '@quillsign/core/plans'
import { isApiClientError } from '../../lib/api'
import { isSelfHosted } from '../../app/edition'

// The plan's `templates` limit (Free: 3, others unlimited) — decision backend:templates-api.

export interface TemplateQuota {
  used: number
  /** null = unlimited. */
  limit: number | null
  atLimit: boolean
  /** Cheapest cloud plan without the limit ("Pro"), for the upgrade notice. */
  upgradePlan: string
  cloud: boolean
}

const ORDER: PlanId[] = ['free', 'pro', 'team', 'enterprise']

export function templateQuota(ent: Entitlements | undefined): TemplateQuota | null {
  if (!ent) return null
  const used = ent.usage.templates
  const limit = ent.limits.templates
  const upgrade = ORDER.map((id) => PLANS[id]).find((p) => p.limits.templates === null) ?? PLANS.pro
  return { used, limit, atLimit: limit !== null && used >= limit, upgradePlan: upgrade.name, cloud: !isSelfHosted(ent) }
}

/** 402 quota_exceeded for templates: details {key:'templates', limit, used}. */
export function isTemplateQuotaError(err: unknown): boolean {
  if (!isApiClientError(err, 'quota_exceeded')) return false
  const d = err.details as { key?: string } | undefined
  return !d || d.key === undefined || d.key === 'templates'
}
