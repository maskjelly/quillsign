import type { AnalyticsBreakdownRow, AnalyticsSenderRow, AnalyticsTemplateRow } from '@quillsign/core'
import type { ReactNode } from 'react'
import { Table, type Column } from '../web'
import { formatCount, formatDuration, formatRate } from './format'

// Per-sender and per-template breakdowns (cohort = envelopes sent in the range; time = completed in the range).

const num = (label: string, value: ReactNode) => (
  <span className="qs-an-num">
    <span className="qs-an-mlabel">{label} </span>
    {value}
  </span>
)

function metricColumns<T extends AnalyticsBreakdownRow>(): Column<T>[] {
  return [
    { key: 'sent', header: 'Sent', align: 'end', width: '72px', cell: (r) => num('Sent', formatCount(r.cohort.sent)) },
    { key: 'completed', header: 'Completed', align: 'end', width: '108px', cell: (r) => num('Completed', formatCount(r.cohort.completed)) },
    { key: 'rate', header: 'Rate', align: 'end', width: '76px', cell: (r) => num('Rate', formatRate(r.cohort.completionRate)) },
    { key: 'time', header: 'Median time', align: 'end', width: '116px', cell: (r) => num('Median time', formatDuration(r.timeToComplete.medianMs)) },
  ]
}

export function SenderTable({ rows, loading }: { rows: AnalyticsSenderRow[]; loading: boolean }) {
  const columns: Column<AnalyticsSenderRow>[] = [
    {
      key: 'sender',
      header: 'Sender',
      mobile: 'primary',
      cell: (r) => (
        <span className="qs-an-who">
          <span className="qs-an-who__name">{r.sender.name || r.sender.email}</span>
          {r.sender.name && <span className="qs-an-who__sub">{r.sender.email}</span>}
        </span>
      ),
    },
    ...metricColumns<AnalyticsSenderRow>(),
  ]
  return (
    <Table
      className="qs-an-fixed"
      caption="Envelopes by sender"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.sender.id}
      loading={loading}
      skeletonRows={3}
      empty={<p className="qs-an-none">No one sent envelopes in this period.</p>}
    />
  )
}

export function TemplateTable({ rows, loading }: { rows: AnalyticsTemplateRow[]; loading: boolean }) {
  const columns: Column<AnalyticsTemplateRow>[] = [
    {
      key: 'template',
      header: 'Template',
      mobile: 'primary',
      cell: (r) => (
        <span className="qs-an-who">
          <span className={r.template ? 'qs-an-who__name' : 'qs-an-who__name is-muted'}>
            {r.template ? r.template.title || 'Untitled template' : 'No template'}
          </span>
        </span>
      ),
    },
    ...metricColumns<AnalyticsTemplateRow>(),
  ]
  return (
    <Table
      className="qs-an-fixed"
      caption="Envelopes by template"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.template?.id ?? 'none'}
      loading={loading}
      skeletonRows={3}
      empty={<p className="qs-an-none">No envelopes in this period came from a template.</p>}
    />
  )
}
