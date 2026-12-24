import type { AnalyticsPendingResponse, AnalyticsReport, AnalyticsReportQuery } from '@quillsign/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api, isApiClientError } from '../web'

// GET /api/ee/analytics/report and /pending (decision ee:analytics-api). The server caches for 60 s.
export const getAnalyticsReport = (q: AnalyticsReportQuery, signal?: AbortSignal) =>
  api.get<AnalyticsReport>('/ee/analytics/report', { query: { ...q }, signal })
export const getAnalyticsPending = (limit: number, signal?: AbortSignal) =>
  api.get<AnalyticsPendingResponse>('/ee/analytics/pending', { query: { limit }, signal })

export const analyticsKey = (workspaceId: string | undefined) => ['ee', 'analytics', workspaceId] as const

// 402/403/422 won't change on retry; everything else retries once.
const retry = (count: number, err: Error) =>
  !(isApiClientError(err) && [402, 403, 422].includes(err.status)) && count < 1

export function useAnalyticsReport(workspaceId: string | undefined, q: AnalyticsReportQuery, enabled: boolean) {
  return useQuery({
    queryKey: [...analyticsKey(workspaceId), 'report', q],
    queryFn: ({ signal }) => getAnalyticsReport(q, signal),
    enabled,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry,
  })
}

export const PENDING_LIMIT = 10
export function useAnalyticsPending(workspaceId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [...analyticsKey(workspaceId), 'pending', PENDING_LIMIT],
    queryFn: ({ signal }) => getAnalyticsPending(PENDING_LIMIT, signal),
    enabled,
    staleTime: 60_000,
    retry,
  })
}
