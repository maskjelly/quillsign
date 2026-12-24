import type { AnalyticsCohort, DurationStats } from '@quillsign/core'

/** Nearest-rank percentile (p in 0..100) of an ascending array; null when empty. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!
}

export function durationStats(values: number[]): DurationStats {
  if (values.length === 0) return { count: 0, medianMs: null, p90Ms: null, averageMs: null }
  const sorted = [...values].sort((a, b) => a - b)
  const sum = sorted.reduce((s, v) => s + v, 0)
  return {
    count: sorted.length,
    medianMs: percentile(sorted, 50),
    p90Ms: percentile(sorted, 90),
    averageMs: Math.round(sum / sorted.length),
  }
}

export type CohortTally = Omit<AnalyticsCohort, 'completionRate'>

export const emptyCohort = (): CohortTally => ({ sent: 0, completed: 0, declined: 0, voided: 0, expired: 0, pending: 0 })

export function finishCohort(t: CohortTally): AnalyticsCohort {
  return { ...t, completionRate: t.sent === 0 ? null : Math.round((t.completed / t.sent) * 10_000) / 10_000 }
}
