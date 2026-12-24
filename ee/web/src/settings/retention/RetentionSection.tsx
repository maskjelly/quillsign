import type { LegalHoldListItem, RetentionPolicy } from '@quillsign/core'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { History, Lock, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { EmptyState, envelopePath, FeatureGate, formatDate, formatDateTime, Notice, SegmentedControl, Skeleton, Table, Tooltip, type Column } from '../community'
import { errorText, PersonName, splitPerson, SettingsCard, Tag, useActiveWorkspace } from '../shared'
import { describeDays, getRetentionPolicy, listLegalHolds, retentionKeys } from './api'
import { PolicyCard } from './PolicyCard'

/** Settings > Retention (task #161 settings half, decision commercial:retention). Registered by retention.section.tsx. */
export function RetentionSection() {
  const { isAdmin } = useActiveWorkspace()
  const policy = useQuery({ queryKey: retentionKeys.policy, queryFn: getRetentionPolicy })
  return (
    <FeatureGate
      feature="retention_policies"
      title="A retention policy"
      description="Set how long finished envelopes keep their files, keep a version history of every change, and put envelopes on legal hold."
    >
      {policy.isPending ? (
        <div className="qse-stack" aria-busy="true">
          <Skeleton height={300} radius={8} />
          <Skeleton height={160} radius={8} />
        </div>
      ) : policy.isError ? (
        <Notice tone="error" title="Couldn’t load the retention policy">
          {errorText(policy.error)}
        </Notice>
      ) : (
        <>
          <PolicyCard view={policy.data} canEdit={isAdmin} />
          <HistoryCard history={policy.data.history} planDays={policy.data.effective.planRetentionDays} />
          {isAdmin && <HoldsCard />}
        </>
      )}
    </FeatureGate>
  )
}

function ruleText(p: RetentionPolicy, planDays: number | null): string {
  if (p.mode === 'plan') return planDays === null ? 'Plan default (kept indefinitely)' : `Plan default (${describeDays(planDays)})`
  if (p.mode === 'forever') return 'Kept indefinitely'
  return `Delete after ${describeDays(p.days)}`
}

/** Every policy version, newest first (versions are append-only). */
function HistoryCard({ history, planDays }: { history: RetentionPolicy[]; planDays: number | null }) {
  const columns: Column<RetentionPolicy & { version: number }>[] = [
    {
      key: 'version',
      header: 'Version',
      width: '96px',
      mobile: 'secondary',
      cell: (p) => (
        <span className="qse-version">
          <span className="qse-tabular">v{p.version}</span>
          {p.version === history.length && <Tag tone="success">Current</Tag>}
        </span>
      ),
    },
    { key: 'rule', header: 'Rule', mobile: 'primary', cell: (p) => <span className="qse-strong">{ruleText(p, planDays)}</span> },
    { key: 'by', header: 'Changed by', cell: (p) => <PersonName label={p.createdBy.label} /> },
    {
      key: 'at',
      header: 'Date',
      width: '140px',
      align: 'end',
      cell: (p) => (
        <Tooltip content={formatDateTime(p.createdAt)}>
          <time dateTime={p.createdAt} className="qse-tabular qse-muted">
            {formatDate(p.createdAt)}
          </time>
        </Tooltip>
      ),
    },
  ]
  const rows = history.map((p, i) => ({ ...p, version: history.length - i }))
  return (
    <SettingsCard id="retention-history" layout="stacked" flush title="Version history" description="Every change to the policy is kept, with who made it and when.">
      <Table
        caption="Retention policy versions"
        className="qse-compact-table"
        columns={columns}
        rows={rows}
        rowKey={(p) => p.id}
        empty={<EmptyState icon={<History size={24} aria-hidden />} title="No changes yet" description="The plan default applies. Changes you save appear here as versions." />}
      />
    </SettingsCard>
  )
}

/** Envelopes on legal hold (owners/admins). Holds are placed and released on the envelope page. */
function HoldsCard() {
  const [status, setStatus] = useState<'active' | 'all'>('active')
  const q = useQuery({ queryKey: retentionKeys.holds(status), queryFn: () => listLegalHolds(status) })
  const columns: Column<LegalHoldListItem>[] = [
    {
      key: 'envelope',
      header: 'Envelope',
      mobile: 'primary',
      cell: (h) => (
        <span className="qse-cell-2">
          <Link to={envelopePath(h.envelopeId)} className="qse-link">
            {h.envelopeTitle}
          </Link>
          <span className="qse-muted qse-truncate" title={h.reason}>
            {h.reason}
          </span>
        </span>
      ),
    },
    { key: 'by', header: 'Placed by', width: '180px', cell: (h) => <PersonName label={h.placedBy.label} /> },
    {
      key: 'status',
      header: 'Status',
      width: '132px',
      mobile: 'secondary',
      cell: (h) =>
        h.releasedAt ? (
          <Tooltip content={`Released by ${h.releasedBy ? splitPerson(h.releasedBy.label).name : 'someone'}${h.releaseReason ? `: ${h.releaseReason}` : ''}`}>
            <span>
              <Tag>Released</Tag>
            </span>
          </Tooltip>
        ) : (
          <Tag tone="warning" icon={<Lock size={12} aria-hidden />}>
            On hold
          </Tag>
        ),
    },
    {
      key: 'at',
      header: 'Placed',
      width: '128px',
      align: 'end',
      cell: (h) => (
        <Tooltip content={formatDateTime(h.placedAt)}>
          <time dateTime={h.placedAt} className="qse-tabular qse-muted">
            {formatDate(h.placedAt)}
          </time>
        </Tooltip>
      ),
    },
  ]
  return (
    <SettingsCard
      id="retention-holds"
      layout="stacked"
      flush
      title="Legal holds"
      description="Envelopes on hold are never deleted, by the retention policy or by anyone. Place or release a hold from the envelope’s page."
      actions={
        <SegmentedControl
          label="Show"
          size="sm"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'all', label: 'All' },
          ]}
        />
      }
    >
      {q.isError ? (
        <div className="qse-pad">
          <Notice tone="error">{errorText(q.error)}</Notice>
        </div>
      ) : (
        <Table
          caption="Legal holds"
          className="qse-compact-table"
          columns={columns}
          rows={q.data?.items ?? []}
          rowKey={(h) => h.id}
          loading={q.isPending}
          skeletonRows={3}
          empty={
            <EmptyState
              icon={<ShieldCheck size={24} aria-hidden />}
              title={status === 'active' ? 'No envelopes are on legal hold' : 'No legal holds yet'}
              description="When litigation or an investigation needs records preserved, open the envelope and choose Place legal hold."
            />
          }
        />
      )}
    </SettingsCard>
  )
}
