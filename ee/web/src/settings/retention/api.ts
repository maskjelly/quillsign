import type { LegalHoldListItem, RetentionPolicyView, UpdateRetentionPolicyRequest, WorkspaceRetention } from '@quillsign/core'
import { api } from '../community'

// Retention (decision commercial:retention): community GET /api/retention, ee /api/ee/retention/*.

export const retentionKeys = {
  workspace: ['retention', 'workspace'] as const,
  policy: ['ee', 'retention', 'policy'] as const,
  holds: (status: 'active' | 'all') => ['ee', 'retention', 'holds', status] as const,
}

export const getWorkspaceRetention = () => api.get<WorkspaceRetention>('/retention')
export const getRetentionPolicy = () => api.get<RetentionPolicyView>('/ee/retention/policy')
export const putRetentionPolicy = (body: UpdateRetentionPolicyRequest) => api.put<RetentionPolicyView>('/ee/retention/policy', body)
export const listLegalHolds = (status: 'active' | 'all') => api.get<{ items: LegalHoldListItem[] }>('/ee/retention/holds', { query: { status } })

/** "365 days", "1 year", "Forever". */
export function describeDays(days: number | null): string {
  if (days === null) return 'Kept indefinitely'
  if (days % 365 === 0) return `${days / 365} ${days === 365 ? 'year' : 'years'}`
  return `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}`
}

/** Rough length of a non-round window ("about 4.8 years", "about 3 months"); null when the day count says it all. */
export function approxDays(days: number): string | null {
  if (!Number.isFinite(days) || days < 60) return null
  if (days % 365 === 0) return null
  if (days >= 365) return `about ${(days / 365).toFixed(1).replace(/\.0$/, '')} years`
  return `about ${Math.round(days / 30.4)} months`
}
