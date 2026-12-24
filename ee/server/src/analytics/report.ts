import {
  currentRoutingOrder,
  type AnalyticsBucket,
  type AnalyticsCounts,
  type AnalyticsInterval,
  type AnalyticsPendingEnvelope,
  type AnalyticsRange,
  type AnalyticsReport,
  type AnalyticsSenderRow,
  type AnalyticsTemplateRow,
  type UserRef,
} from '@quillsign/core'
import type { Deps } from '@quillsign/server/plugin-api'
import { loadEnvelopeFacts, loadOldestPending, loadRecipients, loadTemplateLinks, loadUsers, type EnvelopeFact, type RecipientLite, type UserLite } from './queries'
import { durationStats, emptyCohort, finishCohort, type CohortTally } from './stats'
import { addDays, startOfLocalDay, weekStart } from './time'

export interface ResolvedRange { from: string; to: string; tz: string; interval: AnalyticsInterval }

type EventKey = keyof AnalyticsCounts
const EVENT_TIMES: [EventKey, (f: EnvelopeFact) => number | null][] = [
  ['sent', (f) => f.sentAt],
  ['completed', (f) => f.completedAt],
  ['declined', (f) => f.declinedAt],
  ['voided', (f) => f.voidedAt],
  ['expired', (f) => f.expiredAt],
]

const zeroCounts = (): AnalyticsCounts => ({ sent: 0, completed: 0, declined: 0, voided: 0, expired: 0 })
const iso = (ms: number) => new Date(ms).toISOString()

/** Bucket start dates and the instant each bucket begins; the last boundary is the exclusive range end. */
function buckets(range: ResolvedRange) {
  const starts: string[] = []
  const first = range.interval === 'week' ? weekStart(range.from) : range.from
  const step = range.interval === 'week' ? 7 : 1
  for (let d = first; d <= range.to; d = addDays(d, step)) starts.push(d)
  const boundaries = starts.map((d) => startOfLocalDay(d, range.tz))
  return { starts, boundaries }
}

/** Index of the bucket containing instant t (boundaries ascending, t inside the range). */
function bucketIndex(boundaries: number[], t: number): number {
  let lo = 0
  let hi = boundaries.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (boundaries[mid]! <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

interface Group { cohort: CohortTally; completions: number[] }
const newGroup = (): Group => ({ cohort: emptyCohort(), completions: [] })

function tallyCohort(t: CohortTally, f: EnvelopeFact) {
  t.sent++
  if (f.status === 'completed') t.completed++
  else if (f.status === 'declined') t.declined++
  else if (f.status === 'voided') t.voided++
  else if (f.status === 'expired') t.expired++
  else t.pending++
}

const byVolume = <T extends { cohort: { sent: number; completed: number } }>(a: T, b: T) =>
  b.cohort.sent - a.cohort.sent || b.cohort.completed - a.cohort.completed

export async function buildReport(deps: Deps, workspaceId: string, range: ResolvedRange): Promise<AnalyticsReport> {
  const start = startOfLocalDay(range.from, range.tz)
  const end = startOfLocalDay(addDays(range.to, 1), range.tz)
  const inRange = (t: number | null): t is number => t !== null && t >= start && t < end

  const [facts, templateLinks] = await Promise.all([
    loadEnvelopeFacts(deps, workspaceId, start, end),
    loadTemplateLinks(deps, workspaceId, start, end),
  ])
  const { starts, boundaries } = buckets(range)
  const series: AnalyticsBucket[] = starts.map((s) => ({ start: s, ...zeroCounts() }))
  const totals = zeroCounts()
  const cohort = emptyCohort()
  const completions: number[] = []
  const firstViews: number[] = []
  const senders = new Map<string, Group>()
  const templateOf = new Map<string, string>()
  const templateTitles = new Map<string, { title: string | null; sentAt: number }>()
  for (const l of templateLinks) {
    templateOf.set(l.envelopeId, l.templateId)
    const seen = templateTitles.get(l.templateId)
    if (!seen || l.sentAt >= seen.sentAt) templateTitles.set(l.templateId, { title: l.templateTitle, sentAt: l.sentAt })
  }
  const templates = new Map<string | null, Group>()
  const groupsFor = (f: EnvelopeFact): Group[] => {
    const tplKey = templateLinks.length ? (templateOf.get(f.id) ?? null) : undefined
    let s = senders.get(f.createdBy)
    if (!s) senders.set(f.createdBy, (s = newGroup()))
    if (tplKey === undefined) return [s]
    let t = templates.get(tplKey)
    if (!t) templates.set(tplKey, (t = newGroup()))
    return [s, t]
  }

  for (const f of facts) {
    for (const [key, at] of EVENT_TIMES) {
      const t = at(f)
      if (!inRange(t)) continue
      totals[key]++
      series[bucketIndex(boundaries, t)]![key]++
    }
    const sentInRange = inRange(f.sentAt)
    const completedInRange = f.status === 'completed' && inRange(f.completedAt)
    if (!sentInRange && !completedInRange) continue
    const groups = groupsFor(f)
    if (sentInRange) {
      tallyCohort(cohort, f)
      for (const g of groups) tallyCohort(g.cohort, f)
      if (f.firstViewedAt !== null && f.firstViewedAt >= f.sentAt) firstViews.push(f.firstViewedAt - f.sentAt)
    }
    if (completedInRange) {
      const d = Math.max(0, f.completedAt! - f.sentAt)
      completions.push(d)
      for (const g of groups) g.completions.push(d)
    }
  }

  const people = await loadUsers(deps, [...senders.keys()])
  const senderRows: AnalyticsSenderRow[] = [...senders].map(([id, g]) => ({
    sender: userRef(id, people),
    cohort: finishCohort(g.cohort),
    timeToComplete: durationStats(g.completions),
  }))
  const templateRows: AnalyticsTemplateRow[] = [...templates].map(([id, g]) => ({
    template: id === null ? null : { id, title: templateTitles.get(id)?.title ?? null },
    cohort: finishCohort(g.cohort),
    timeToComplete: durationStats(g.completions),
  }))

  const resolved: AnalyticsRange = { ...range, startsAt: iso(start), endsAt: iso(end) }
  return {
    range: resolved,
    generatedAt: deps.clock().toISOString(),
    totals,
    series,
    cohort: finishCohort(cohort),
    timeToComplete: durationStats(completions),
    timeToFirstView: durationStats(firstViews),
    senders: senderRows.sort(byVolume),
    templates: templateRows.sort(byVolume),
  }
}

function userRef(id: string, people: Map<string, UserLite>): UserRef {
  const u = people.get(id)
  return u ? { id: u.id, name: u.name, email: u.email } : { id, name: 'Former user', email: '' }
}

export async function buildPending(deps: Deps, workspaceId: string, limit: number): Promise<AnalyticsPendingEnvelope[]> {
  const rows = await loadOldestPending(deps, workspaceId, limit)
  if (rows.length === 0) return []
  const [rcps, people] = await Promise.all([
    loadRecipients(deps, rows.map((r) => r.id)),
    loadUsers(deps, [...new Set(rows.map((r) => r.createdBy))]),
  ])
  const byEnvelope = new Map<string, RecipientLite[]>()
  for (const x of rcps) byEnvelope.set(x.envelopeId, [...(byEnvelope.get(x.envelopeId) ?? []), x])
  const now = deps.clock().getTime()
  return rows.map((r) => {
    const list = byEnvelope.get(r.id) ?? []
    const signers = list.filter((x) => x.role === 'signer')
    const step = currentRoutingOrder(list.map((x, i) => ({ id: String(i), role: x.role, status: x.status, routingOrder: x.routingOrder })))
    const lastViewed = Math.max(...list.map((x) => x.viewedAt?.getTime() ?? 0), 0)
    return {
      id: r.id,
      title: r.title,
      sender: userRef(r.createdBy, people),
      sentAt: r.sentAt.toISOString(),
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      ageMs: Math.max(0, now - r.sentAt.getTime()),
      signersSigned: signers.filter((x) => x.status === 'signed').length,
      signersTotal: signers.length,
      lastViewedAt: lastViewed > 0 ? iso(lastViewed) : null,
      waitingOn: signers
        .filter((x) => x.routingOrder === step && x.status !== 'signed' && x.status !== 'declined')
        .map((x) => ({ name: x.name, email: x.email, status: x.status as 'pending' | 'sent' | 'viewed' })),
    }
  })
}
