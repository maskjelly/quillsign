import type { AnalyticsPendingResponse, AnalyticsReport } from '@quillsign/core'
import {
  AppError,
  createRouter,
  parseWith,
  requireAuth,
  requireFeature,
  validationFailed,
  type AuthContext,
  type Deps,
} from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { createTtlCache } from './cache'
import { buildPending, buildReport, type ResolvedRange } from './report'
import { addDays, daysBetween, isValidTimeZone, localDateOf, parseLocalDate } from './time'

// Analytics API (task #98, decision ee:analytics-api). Team plan feature 'analytics'.
//   GET /api/ee/analytics/report?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=Europe/Berlin&interval=day|week
//   GET /api/ee/analytics/pending?limit=10
// Workspace-wide numbers (including other senders), so owner/admin only. Cached for CACHE_TTL_MS.

export const CACHE_TTL_MS = 60_000
export const MAX_RANGE_DAYS = 366
const DEFAULT_RANGE_DAYS = 30
const DAILY_UP_TO_DAYS = 92

const localDate = z.string().refine((s) => parseLocalDate(s) !== null, 'Use a calendar date like 2026-12-01.')
export const reportQuery = z.object({
  from: localDate.optional(),
  to: localDate.optional(),
  tz: z.string().default('UTC').refine(isValidTimeZone, 'Use an IANA time zone such as Europe/Berlin.'),
  interval: z.enum(['day', 'week']).optional(),
})
export const pendingQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) })

function assertCanView(auth: AuthContext) {
  if (auth.role !== 'owner' && auth.role !== 'admin') {
    throw new AppError('forbidden', 'Only workspace owners and admins can view analytics.')
  }
}

export function resolveRange(q: z.output<typeof reportQuery>, now: Date): ResolvedRange {
  const to = q.to ?? localDateOf(now.getTime(), q.tz)
  const from = q.from ?? addDays(to, -(DEFAULT_RANGE_DAYS - 1))
  const days = daysBetween(from, to) + 1
  if (days < 1) throw validationFailed([{ path: 'from', message: 'The start date must be on or before the end date.' }])
  if (days > MAX_RANGE_DAYS) throw validationFailed([{ path: 'from', message: `Choose a range of at most ${MAX_RANGE_DAYS} days.` }])
  return { from, to, tz: q.tz, interval: q.interval ?? (days <= DAILY_UP_TO_DAYS ? 'day' : 'week') }
}

export function analyticsRoutes(deps: Deps) {
  const r = createRouter()
  const now = () => deps.clock().getTime()
  const reports = createTtlCache<AnalyticsReport>({ ttlMs: CACHE_TTL_MS, max: 500, now })
  const pending = createTtlCache<AnalyticsPendingResponse>({ ttlMs: CACHE_TTL_MS, max: 500, now })

  r.use('*', requireFeature('analytics'))

  r.get('/report', async (c) => {
    const auth = requireAuth(c)
    assertCanView(auth)
    const range = resolveRange(parseWith(reportQuery, c.req.query()), deps.clock())
    const key = `${auth.workspaceId}|${range.from}|${range.to}|${range.tz}|${range.interval}`
    const report = await reports.get(key, () => buildReport(deps, auth.workspaceId, range))
    c.header('Cache-Control', `private, max-age=${CACHE_TTL_MS / 1000}`)
    return c.json<AnalyticsReport>(report)
  })

  r.get('/pending', async (c) => {
    const auth = requireAuth(c)
    assertCanView(auth)
    const { limit } = parseWith(pendingQuery, c.req.query())
    const body = await pending.get(`${auth.workspaceId}|${limit}`, async () => ({
      generatedAt: deps.clock().toISOString(),
      items: await buildPending(deps, auth.workspaceId, limit),
    }))
    c.header('Cache-Control', `private, max-age=${CACHE_TTL_MS / 1000}`)
    return c.json<AnalyticsPendingResponse>(body)
  })

  return r
}
