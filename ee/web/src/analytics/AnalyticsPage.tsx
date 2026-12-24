import type { AnalyticsInterval, AnalyticsReport } from '@quillsign/core'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { ChartLine, Plus } from 'lucide-react'
import {
  Button, Card, cx, EmptyState, FeatureGate, isApiClientError, LinkButton, Notice, ROUTES, SegmentedControl, Select, Skeleton,
  TextField, useFeature, useSession,
} from '../web'
import { ActivityChart, ActivityTable, LINES } from './ActivityChart'
import { useAnalyticsPending, useAnalyticsReport } from './api'
import { SenderTable, TemplateTable } from './BreakdownTables'
import { formatRange } from './format'
import { KpiTiles } from './KpiTiles'
import { OutcomeBar } from './OutcomeBar'
import { PendingList } from './PendingList'
import { daysBetween, MAX_DAILY_DAYS, PRESETS, readRange, timeZoneOptions, todayIn, toQuery, type RangePreset } from './range'
import './analytics.css'

/** Team analytics dashboard (task #116; API decision ee:analytics-api). Owners and admins only. */
export default function AnalyticsPage() {
  const { session } = useSession()
  const workspace = session?.workspaces.find((w) => w.id === session.activeWorkspaceId)
  const canView = workspace?.role === 'owner' || workspace?.role === 'admin'
  const feature = useFeature('analytics')

  return (
    <div className="qs-page qs-an">
      <header className="qs-page__head">
        <div>
          <h1 className="qs-page__title">Analytics</h1>
          <p className="qs-page__lede">How many envelopes go out, how fast they come back signed, and what is still waiting.</p>
        </div>
      </header>
      {feature.enabled && !canView ? (
        <Notice tone="info" title="Analytics is available to workspace owners and admins.">
          Ask an owner or admin of {workspace?.name ?? 'this workspace'} if you need these numbers.
        </Notice>
      ) : (
        <FeatureGate
          feature="analytics"
          title="Analytics"
          description="Track sent and completed envelopes, completion rate, time to sign, and which envelopes are waiting longest."
        >
          <Dashboard workspaceId={workspace?.id} enabled={feature.enabled && canView} />
        </FeatureGate>
      )}
    </div>
  )
}

function Dashboard({ workspaceId, enabled }: { workspaceId: string | undefined; enabled: boolean }) {
  const [params, setParams] = useSearchParams()
  const range = useMemo(() => readRange(params), [params])
  const canFetch = enabled && !range.error
  const report = useAnalyticsReport(workspaceId, toQuery(range), canFetch)
  const pending = useAnalyticsPending(workspaceId, canFetch)
  const [view, setView] = useState<'chart' | 'table'>('chart')

  const update = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        for (const [k, v] of Object.entries(patch)) v === null ? next.delete(k) : next.set(k, v)
        return next
      },
      { replace: true },
    )
  const setPreset = (preset: RangePreset) =>
    update(preset === 'custom' ? { range: 'custom', from: range.from, to: range.to } : { range: preset, from: null, to: null })

  const data: AnalyticsReport | undefined = report.data
  const loading = canFetch && report.isPending
  const stale = report.isPlaceholderData || (report.isFetching && !report.isPending)
  const span = range.error ? 0 : daysBetween(range.from, range.to)
  const tzOptions = useMemo(() => timeZoneOptions(range.tz), [range.tz])
  const quiet = !!data && data.cohort.sent === 0 && Object.values(data.totals).every((v) => v === 0)
  const error = report.error
  const chartLabel = data
    ? `Envelopes sent and completed per ${data.range.interval}, ${formatRange(data.range.from, data.range.to)}`
    : 'Envelopes sent and completed'

  return (
    <div className="qs-an__body">
      <div className="qs-an-toolbar" role="group" aria-label="Report options">
        <div className="qs-an-control">
          <span className="qs-an-control__label" aria-hidden="true">
            Date range
          </span>
          <SegmentedControl label="Date range" value={range.preset} onChange={setPreset} options={PRESETS.map((p) => ({ value: p.value, label: p.label }))} />
        </div>
        {range.preset === 'custom' && (
          <div className="qs-an-dates">
            <TextField type="date" label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && update({ from: e.target.value })} />
            <TextField type="date" label="To" value={range.to} max={todayIn(range.tz)} onChange={(e) => e.target.value && update({ to: e.target.value })} />
          </div>
        )}
        <div className="qs-an-control">
          <span className="qs-an-control__label" aria-hidden="true">
            Group by
          </span>
          <SegmentedControl<AnalyticsInterval>
            label="Group by"
            value={range.interval}
            onChange={(v) => update({ interval: v })}
            options={[
              { value: 'day', label: 'Day', disabled: span > MAX_DAILY_DAYS },
              { value: 'week', label: 'Week' },
            ]}
          />
        </div>
        <Select
          label="Time zone"
          fieldClassName="qs-an-tz"
          value={range.tz}
          onChange={(e) => update({ tz: e.target.value })}
          options={tzOptions}
        />
      </div>

      {range.error ? (
        <Notice tone="warning" title="Check the dates">
          {range.error}
        </Notice>
      ) : (
        <p className="qs-an-scope" aria-live="polite">
          {formatRange(range.from, range.to)} · times in {range.tz.replace(/_/g, ' ')}
          {stale && <span className="qs-an-scope__busy"> · Updating…</span>}
        </p>
      )}

      {error && <ReportError error={error} onRetry={() => report.refetch()} />}

      <div className={cx('qs-an__report', stale && 'is-stale')}>
        <KpiTiles report={data} loading={loading} />

        <Card
          title="Activity"
          description={`Envelopes sent and completed per ${range.interval}`}
          actions={
            !quiet && data ? (
              <SegmentedControl
                size="sm"
                label="Show activity as"
                value={view}
                onChange={setView}
                options={[
                  { value: 'chart', label: 'Chart' },
                  { value: 'table', label: 'Table' },
                ]}
              />
            ) : undefined
          }
        >
          {loading ? (
            <Skeleton height={248} radius={6} />
          ) : quiet ? (
            <EmptyState
              icon={<ChartLine aria-hidden />}
              title="No envelope activity in this period"
              description="Envelopes you and your team send will show up here."
              action={
                <LinkButton to={ROUTES.newEnvelope} variant="primary" leadingIcon={<Plus aria-hidden />}>
                  New envelope
                </LinkButton>
              }
            />
          ) : data && view === 'table' ? (
            <ActivityTable series={data.series} interval={data.range.interval} />
          ) : (
            <>
              <ul className="qs-an-legend" aria-label="Legend">
                {LINES.map((s) => (
                  <li key={s.key}>
                    <span className={`qs-an-key is-${s.tone}`} aria-hidden="true" />
                    <span className="qs-an-legend__label">{s.label}</span>
                  </li>
                ))}
              </ul>
              <ActivityChart series={data?.series ?? []} interval={data?.range.interval ?? range.interval} label={chartLabel} />
            </>
          )}
        </Card>

        {!quiet && (
          <>
            <Card title="Where this period’s envelopes stand" description="Envelopes sent in this period, by their status today">
              {loading ? <Skeleton height={56} radius={6} /> : <OutcomeBar cohort={data?.cohort ?? EMPTY_COHORT} />}
            </Card>

            <div className="qs-an-split">
              <Section title="By sender" description="Envelopes each person sent in this period">
                <SenderTable rows={data?.senders ?? []} loading={loading} />
              </Section>
              <Section title="By template" description="Envelopes created from each template">
                <TemplateTable rows={data?.templates ?? []} loading={loading} />
              </Section>
            </div>
          </>
        )}
      </div>

      <Section title="Waiting longest" description="Out for signature, oldest first">
        {pending.error && !isLocked(pending.error) ? (
          <Notice tone="error" title="Couldn’t load waiting envelopes." action={<Button size="sm" onClick={() => pending.refetch()}>Try again</Button>}>
            {pending.error.message}
          </Notice>
        ) : (
          <PendingList items={pending.data?.items ?? []} loading={canFetch && pending.isPending} />
        )}
      </Section>
    </div>
  )
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="qs-an-section" aria-labelledby={id}>
      <header className="qs-an-section__head">
        <h2 id={id} className="qs-an-section__title">
          {title}
        </h2>
        <p className="qs-an-section__desc">{description}</p>
      </header>
      {children}
    </section>
  )
}

const EMPTY_COHORT = { sent: 0, completed: 0, declined: 0, voided: 0, expired: 0, pending: 0, completionRate: null }
const isLocked = (err: unknown) => isApiClientError(err) && (err.status === 402 || err.status === 403)

function ReportError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  if (isApiClientError(error) && error.status === 402)
    return <Notice tone="info" title="Analytics isn’t included in this workspace’s plan.">Upgrade to Team to see these reports.</Notice>
  if (isApiClientError(error) && error.status === 403)
    return <Notice tone="info" title="Analytics is available to workspace owners and admins." />
  if (isApiClientError(error) && error.status === 422)
    return (
      <Notice tone="warning" title="That range can’t be reported.">
        {error.message}
      </Notice>
    )
  return (
    <Notice tone="error" title="Couldn’t load analytics." action={<Button size="sm" onClick={onRetry}>Try again</Button>}>
      {error.message}
    </Notice>
  )
}
