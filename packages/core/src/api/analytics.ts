import type { UserRef } from './auth'
import type { Id, IsoDateTime } from './common'

// ---- ee analytics (Team plan, feature key 'analytics'; task #98, decision ee:analytics-api) ----
// GET /api/ee/analytics/report?from&to&tz&interval   GET /api/ee/analytics/pending?limit
// Owner/admin of the active workspace only. Responses are cached server-side for up to 60 s.

/** Calendar date in the report's time zone, YYYY-MM-DD. */
export type LocalDate = string
export type AnalyticsInterval = 'day' | 'week'

export interface AnalyticsReportQuery {
  from?: LocalDate          // inclusive; default: 29 days before `to`
  to?: LocalDate            // inclusive; default: today in `tz`
  tz?: string               // IANA zone, default 'UTC'
  interval?: AnalyticsInterval // default: 'day' up to 92 days, else 'week'
}

export interface AnalyticsRange {
  from: LocalDate
  to: LocalDate
  tz: string
  interval: AnalyticsInterval
  startsAt: IsoDateTime     // local midnight of `from`, UTC
  endsAt: IsoDateTime       // local midnight after `to`, UTC (exclusive)
}

/** Lifecycle events that happened inside the range, by the time each one happened. */
export interface AnalyticsCounts { sent: number; completed: number; declined: number; voided: number; expired: number }

/** One bucket; `start` is the bucket's first local day (weeks start on Monday, so the first may begin before `from`). */
export interface AnalyticsBucket extends AnalyticsCounts { start: LocalDate }

/** Envelopes SENT inside the range, by their status now. completionRate = completed / sent (null when sent = 0). */
export interface AnalyticsCohort {
  sent: number
  completed: number
  declined: number
  voided: number
  expired: number
  pending: number
  completionRate: number | null
}

/** Durations in milliseconds; null when count = 0. Median and p90 use the nearest-rank method. */
export interface DurationStats { count: number; medianMs: number | null; p90Ms: number | null; averageMs: number | null }

export interface AnalyticsBreakdownRow {
  cohort: AnalyticsCohort           // envelopes this sender / template sent in the range
  timeToComplete: DurationStats     // its envelopes completed in the range, sent -> completed
}
export interface AnalyticsSenderRow extends AnalyticsBreakdownRow { sender: UserRef }
/** template null = envelopes not created from a template. title is the template title when it was last used. */
export interface AnalyticsTemplateRow extends AnalyticsBreakdownRow { template: { id: Id; title: string | null } | null }

export interface AnalyticsReport {
  range: AnalyticsRange
  generatedAt: IsoDateTime
  totals: AnalyticsCounts
  series: AnalyticsBucket[]
  cohort: AnalyticsCohort
  timeToComplete: DurationStats     // envelopes completed in the range, sent -> completed
  timeToFirstView: DurationStats    // envelopes sent in the range that a signer opened, sent -> first recipient.viewed
  senders: AnalyticsSenderRow[]     // by cohort.sent desc
  templates: AnalyticsTemplateRow[] // by cohort.sent desc; [] when no envelope in the range came from a template
}

export interface AnalyticsPendingRecipient { name: string; email: string; status: 'pending' | 'sent' | 'viewed' }
/** An envelope still out for signature, oldest first. waitingOn = signers of the current routing step not yet signed. */
export interface AnalyticsPendingEnvelope {
  id: Id
  title: string
  sender: UserRef
  sentAt: IsoDateTime
  expiresAt: IsoDateTime | null
  ageMs: number
  signersSigned: number
  signersTotal: number
  lastViewedAt: IsoDateTime | null
  waitingOn: AnalyticsPendingRecipient[]
}
export interface AnalyticsPendingResponse { generatedAt: IsoDateTime; items: AnalyticsPendingEnvelope[] }
