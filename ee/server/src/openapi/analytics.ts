import type {
  AnalyticsBucket, AnalyticsCohort, AnalyticsCounts, AnalyticsPendingEnvelope, AnalyticsPendingRecipient,
  AnalyticsPendingResponse, AnalyticsReport, AnalyticsSenderRow, AnalyticsTemplateRow, DurationStats,
} from '@quillsign/core'
import type { ApiFragment } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { pendingQuery, reportQuery } from '../analytics/routes'

// API description of the ee analytics routes (decision platform:openapi). Routes: ../analytics/routes.ts;
// response shapes: @quillsign/core api/analytics.ts.

const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
const localDate = z.string().meta({ format: 'date', description: "Calendar date (YYYY-MM-DD) in the report's time zone." })
const int = z.number().int()

// The route validators, with parameter descriptions added.
const AnalyticsReportQuery = reportQuery.extend({
  from: reportQuery.shape.from.describe('First day (YYYY-MM-DD), inclusive. Default: 29 days before `to`.'),
  to: reportQuery.shape.to.describe('Last day (YYYY-MM-DD), inclusive. Default: today in `tz`.'),
  tz: reportQuery.shape.tz.describe('IANA time zone, e.g. Europe/Berlin.'),
  interval: reportQuery.shape.interval.describe('Series bucket size. Default: day for ranges up to 92 days, otherwise week.'),
})
const AnalyticsPendingQuery = pendingQuery.extend({
  limit: pendingQuery.shape.limit.describe('Maximum number of envelopes to return.'),
})

const userRef = z.object({ id: z.string(), name: z.string(), email: z.string() })

const countsShape = { sent: int, completed: int, declined: int, voided: int, expired: int }
const AnalyticsCountsSchema = z.object(countsShape) satisfies z.ZodType<AnalyticsCounts>
const AnalyticsBucketSchema = z.object({
  ...countsShape,
  start: localDate.meta({ description: 'First day of the bucket. Weeks start on Monday, so the first may precede `from`.' }),
}) satisfies z.ZodType<AnalyticsBucket>

const AnalyticsCohortSchema = z.object({
  ...countsShape,
  pending: int,
  completionRate: z.number().nullable().meta({ description: 'completed / sent; null when sent is 0.' }),
}) satisfies z.ZodType<AnalyticsCohort>

const AnalyticsDurationStatsSchema = z.object({
  count: int,
  medianMs: z.number().nullable(),
  p90Ms: z.number().nullable(),
  averageMs: z.number().nullable(),
}) satisfies z.ZodType<DurationStats>

const breakdownShape = { cohort: AnalyticsCohortSchema, timeToComplete: AnalyticsDurationStatsSchema }
const AnalyticsSenderRowSchema = z.object({ ...breakdownShape, sender: userRef }) satisfies z.ZodType<AnalyticsSenderRow>
const AnalyticsTemplateRowSchema = z.object({
  ...breakdownShape,
  template: z.object({ id: z.string(), title: z.string().nullable() }).nullable()
    .meta({ description: 'null groups envelopes not created from a template.' }),
}) satisfies z.ZodType<AnalyticsTemplateRow>

const AnalyticsReportSchema = z.object({
  range: z.object({
    from: localDate,
    to: localDate,
    tz: z.string(),
    interval: z.enum(['day', 'week']),
    startsAt: dateTime.meta({ description: 'Local midnight of `from`, in UTC.' }),
    endsAt: dateTime.meta({ description: 'Local midnight after `to`, in UTC (exclusive).' }),
  }),
  generatedAt: dateTime,
  totals: AnalyticsCountsSchema.meta({ description: 'Events that happened inside the range.' }),
  series: z.array(AnalyticsBucketSchema),
  cohort: AnalyticsCohortSchema.meta({ description: 'Envelopes sent inside the range, by their current status.' }),
  timeToComplete: AnalyticsDurationStatsSchema.meta({ description: 'Sent to completed, for envelopes completed in the range.' }),
  timeToFirstView: AnalyticsDurationStatsSchema.meta({ description: 'Sent to first recipient view, for envelopes sent in the range and opened.' }),
  senders: z.array(AnalyticsSenderRowSchema).meta({ description: 'Most envelopes sent first.' }),
  templates: z.array(AnalyticsTemplateRowSchema)
    .meta({ description: 'Most envelopes sent first. Empty when no envelope in the range came from a template.' }),
}) satisfies z.ZodType<AnalyticsReport>

const AnalyticsPendingRecipientSchema = z.object({
  name: z.string(),
  email: z.string(),
  status: z.enum(['pending', 'sent', 'viewed']),
}) satisfies z.ZodType<AnalyticsPendingRecipient>

const AnalyticsPendingEnvelopeSchema = z.object({
  id: z.string(),
  title: z.string(),
  sender: userRef,
  sentAt: dateTime,
  expiresAt: dateTime.nullable(),
  ageMs: int.meta({ description: 'Milliseconds since it was sent.' }),
  signersSigned: int,
  signersTotal: int,
  lastViewedAt: dateTime.nullable(),
  waitingOn: z.array(AnalyticsPendingRecipientSchema)
    .meta({ description: 'Signers of the current routing step who have not signed or declined.' }),
}) satisfies z.ZodType<AnalyticsPendingEnvelope>

const AnalyticsPendingResponseSchema = z.object({
  generatedAt: dateTime,
  items: z.array(AnalyticsPendingEnvelopeSchema),
}) satisfies z.ZodType<AnalyticsPendingResponse>

const common = { tag: 'Analytics', auth: 'user', feature: 'analytics', errors: ['forbidden'] } satisfies Partial<ApiFragment['operations'][number]>

export const analyticsFragment: ApiFragment = {
  operations: [
    {
      ...common, method: 'get', path: '/api/ee/analytics/report',
      summary: 'Get the signing report',
      description: 'Workspace-wide metrics across all senders; owners and admins only. The range covers at most 366 days. Results are cached for up to 60 seconds (see `generatedAt`).',
      query: 'AnalyticsReportQuery',
      responses: { 200: { json: 'AnalyticsReport', description: 'Totals, time series, completion cohort, durations and breakdowns.' } },
    },
    {
      ...common, method: 'get', path: '/api/ee/analytics/pending',
      summary: 'List envelopes awaiting signature',
      description: 'Envelopes still out for signature, oldest first, with who they are waiting on; owners and admins only. Cached for up to 60 seconds.',
      query: 'AnalyticsPendingQuery',
      responses: { 200: { json: 'AnalyticsPendingResponse', description: 'The oldest pending envelopes.' } },
    },
  ],
  requestSchemas: { AnalyticsReportQuery, AnalyticsPendingQuery },
  responseSchemas: {
    AnalyticsReport: AnalyticsReportSchema,
    AnalyticsPendingResponse: AnalyticsPendingResponseSchema,
  },
}
