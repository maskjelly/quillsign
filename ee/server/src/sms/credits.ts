import { newId, PLANS } from '@quillsign/core'
import { AppError, entitlementsFor, getSubscription, type Db, type Deps, type Tx } from '@quillsign/server/plugin-api'
import { and, count, eq } from 'drizzle-orm'
import { smsUsage } from './schema'

// Monthly SMS metering against plan credits (PRODUCT.md §4 pricing: Team 50 credits per user per month,
// then billed per message; Enterprise: included volume). Usage is counted per workspace per UTC month.
//
// Cloud: included = credits per seat x seats; messages beyond it are delivered and marked `overage` for
// billing; a hard cap (SMS_MONTHLY_HARD_CAP, default 3 x included + 100) stops runaway cost.
// Self-host: the operator pays its own provider, so nothing is capped unless SMS_MONTHLY_HARD_CAP is set.

export interface SmsCreditConfig {
  teamCreditsPerSeat: number
  enterpriseCreditsPerSeat: number
  /** Explicit monthly cap per workspace; undefined = default rule above. */
  hardCap?: number
}

export function loadSmsCreditConfig(env: Record<string, string | undefined>): SmsCreditConfig {
  const int = (v: string | undefined) => (v !== undefined && /^\d+$/.test(v.trim()) ? Number(v.trim()) : undefined)
  return {
    teamCreditsPerSeat: int(env.SMS_TEAM_CREDITS_PER_SEAT) ?? 50,
    enterpriseCreditsPerSeat: int(env.SMS_ENTERPRISE_CREDITS_PER_SEAT) ?? 100,
    hardCap: int(env.SMS_MONTHLY_HARD_CAP),
  }
}

export interface SmsUsageSummary {
  period: string // 'YYYY-MM' UTC
  /** Credits included in the plan this month; null = not metered (self-host). */
  included: number | null
  used: number
  overage: number
  /** Messages allowed this month in total; null = no cap. */
  hardCap: number | null
}

export const periodOf = (d: Date) => d.toISOString().slice(0, 7)

type CreditDeps = Pick<Deps, 'db' | 'hooks' | 'clock' | 'config'>

export async function includedCredits(deps: CreditDeps, cfg: SmsCreditConfig, workspaceId: string): Promise<number | null> {
  if (deps.config.mode === 'selfhost') return null
  const ent = await entitlementsFor(deps, workspaceId)
  if (!ent.has('sms_verification')) return 0
  const seats = ent.resolved.seats ?? (await getSubscription(deps, workspaceId))?.seats ?? PLANS[ent.plan].minSeats ?? 1
  if (ent.plan === 'team') return cfg.teamCreditsPerSeat * Math.max(PLANS.team.minSeats ?? 2, seats)
  if (ent.plan === 'enterprise') return cfg.enterpriseCreditsPerSeat * Math.max(1, seats)
  return 0 // feature granted by an override on another plan: every message is overage
}

export async function usedThisMonth(db: Db | Tx, workspaceId: string, period: string): Promise<{ used: number; overage: number }> {
  const rows = await db
    .select({ overage: smsUsage.overage, n: count() })
    .from(smsUsage)
    .where(and(eq(smsUsage.workspaceId, workspaceId), eq(smsUsage.period, period)))
    .groupBy(smsUsage.overage)
  let used = 0
  let overage = 0
  for (const r of rows) {
    used += r.n
    if (r.overage) overage += r.n
  }
  return { used, overage }
}

export async function usageSummary(deps: CreditDeps, cfg: SmsCreditConfig, workspaceId: string): Promise<SmsUsageSummary> {
  const period = periodOf(deps.clock())
  const included = await includedCredits(deps, cfg, workspaceId)
  const { used, overage } = await usedThisMonth(deps.db, workspaceId, period)
  const hardCap = cfg.hardCap ?? (included === null ? null : included * 3 + 100)
  return { period, included, used, overage, hardCap }
}

/** Before sending: 402 quota_exceeded at the hard cap. Returns whether the next message is overage. */
export async function reserveCredit(deps: CreditDeps, cfg: SmsCreditConfig, workspaceId: string): Promise<{ overage: boolean }> {
  const u = await usageSummary(deps, cfg, workspaceId)
  if (u.hardCap !== null && u.used >= u.hardCap) {
    throw new AppError(
      'quota_exceeded',
      'Text-message verification is unavailable right now because the sender reached its monthly limit. Contact the sender.',
      { key: 'sms_per_month', limit: u.hardCap, used: u.used },
    )
  }
  return { overage: u.included !== null && u.used >= u.included }
}

export async function recordUsage(
  db: Db | Tx,
  input: { workspaceId: string; envelopeId: string; recipientId: string; at: Date; overage: boolean; provider: string; providerMessageId: string | null },
): Promise<void> {
  await db.insert(smsUsage).values({
    id: newId('smu'),
    workspaceId: input.workspaceId,
    envelopeId: input.envelopeId,
    recipientId: input.recipientId,
    period: periodOf(input.at),
    segments: 1,
    overage: input.overage,
    provider: input.provider,
    providerMessageId: input.providerMessageId,
    createdAt: input.at,
  })
}
