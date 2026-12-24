import { useEffect, useState } from 'react'
import type { BulkSend, BulkSendRow, BulkSendRowStatus } from '@quillsign/core'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Play, RotateCw } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { bulkSendKey, bulkSendsKey, cancelBulkSend, getBulkSend, listBulkSendRows, resumeBulkSend } from './api'
import {
  Breadcrumb, Button, Card, ConfirmDialog, envelopePath, formatDateTime, HashText, isApiClientError, KeyValueList, LinkButton,
  Notice, Pagination, plural, ProgressBar, Skeleton, Spinner, Table, Tabs, Timeline, unlockHint, useEntitlements, useSession,
  useToast, type Column,
} from './community'
import { eventItem } from './events'
import { BULK_SENDS_PATH } from './paths'
import { BatchStatusBadge, doneCount, isActive, isRunning, RowStatusBadge } from './status'
import { useBulkSendAccess } from './useBulkSendAccess'
import './bulk-send.css'

const POLL_MS = 3000
const ROWS_PAGE = 50
const BILLING_PATH = '/settings/billing'

/** /bulk-sends/:id: live progress, per-row results, cancel/resume and the event log (task #130). */
export default function BulkSendDetailPage() {
  const { id = '' } = useParams()
  const batch = useQuery({
    queryKey: bulkSendKey(id),
    queryFn: () => getBulkSend(id),
    refetchInterval: (q) => (q.state.data && isRunning(q.state.data.status) ? POLL_MS : false),
  })

  if (batch.isPending)
    return (
      <div className="qs-page qs-bulk" aria-busy="true">
        <Skeleton width={200} height={14} />
        <div className="qs-bulk__gap" />
        <Skeleton width={360} height={32} />
        <div className="qs-bulk__gap" />
        <Skeleton height={140} radius={8} />
      </div>
    )
  if (batch.isError)
    return (
      <div className="qs-page qs-bulk">
        <Breadcrumb items={[{ label: 'Bulk send', to: BULK_SENDS_PATH }, { label: 'Not found' }]} />
        <Notice
          tone="error"
          title={isApiClientError(batch.error, 'not_found') ? 'This bulk send doesn’t exist or isn’t in this workspace.' : 'We couldn’t load this bulk send.'}
          action={
            isApiClientError(batch.error, 'not_found') ? (
              <LinkButton to={BULK_SENDS_PATH} size="sm">
                All bulk sends
              </LinkButton>
            ) : (
              <Button size="sm" leadingIcon={<RotateCw aria-hidden />} onClick={() => void batch.refetch()}>
                Try again
              </Button>
            )
          }
        />
      </div>
    )
  return <BatchView batch={batch.data} />
}

function BatchView({ batch }: { batch: BulkSend }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const { session } = useSession()
  const access = useBulkSendAccess()
  const [cancelling, setCancelling] = useState(false)

  const role = session?.workspaces.find((w) => w.id === session.activeWorkspaceId)?.role
  const canManage = (batch.createdBy.id === session?.user.id && role !== 'viewer') || role === 'owner' || role === 'admin'
  const p = batch.progress
  const done = doneCount(batch)

  const store = (next: BulkSend) => {
    client.setQueryData(bulkSendKey(batch.id), next)
    void client.invalidateQueries({ queryKey: bulkSendsKey })
  }

  const resume = useMutation({
    mutationFn: () => resumeBulkSend(batch.id),
    onSuccess: (next) => {
      store(next)
      toast({ tone: 'success', message: 'Resumed. Sending the remaining envelopes.' })
    },
    onError: (err) => toast({ tone: 'error', message: isApiClientError(err) ? err.message : 'Couldn’t resume. Try again.' }),
  })

  const cancel = async () => {
    try {
      store(await cancelBulkSend(batch.id))
    } catch (err) {
      throw new Error(isApiClientError(err) ? err.message : 'Couldn’t cancel. Try again.', { cause: err })
    }
    setCancelling(false)
    toast({ tone: 'success', message: 'Cancelled. Envelopes already sent stay out for signature.' })
  }

  return (
    <div className="qs-page qs-bulk">
      <Breadcrumb items={[{ label: 'Bulk send', to: BULK_SENDS_PATH }, { label: batch.title }]} />
      <header className="qs-page__head qs-bulk__head">
        <div className="qs-bulk__head-text">
          <div className="qs-bulk__head-title">
            <h1 className="qs-page__title">{batch.title}</h1>
            <BatchStatusBadge status={batch.status} />
          </div>
          <p className="qs-page__lede">
            From “{batch.templateTitle}” · started by {batch.createdBy.name} · {formatDateTime(batch.createdAt)}
          </p>
        </div>
        {canManage && isActive(batch.status) && (
          <div className="qs-bulk__actions">
            {batch.status === 'paused' && access.enabled && (
              <Button variant="primary" leadingIcon={<Play aria-hidden />} loading={resume.isPending} onClick={() => resume.mutate()}>
                Resume
              </Button>
            )}
            <Button variant="danger-subtle" leadingIcon={<Ban aria-hidden />} onClick={() => setCancelling(true)}>
              Cancel bulk send
            </Button>
          </div>
        )}
      </header>

      <StateNotice batch={batch} canManage={canManage} />

      <Card className="qs-bulk__progress" aria-live="polite">
        <div className="qs-bulk__progress-head">
          <span className="qs-bulk__progress-label">
            <strong className="qs-bulk__num">{p.sent}</strong> of {plural(p.total, 'envelope')} sent
          </span>
          {isRunning(batch.status) ? (
            <span className="qs-bulk__live">
              <Spinner size={14} /> {batch.status === 'queued' ? 'Starting soon' : 'Sending'}
            </span>
          ) : (
            batch.finishedAt && <span className="qs-bulk__muted">Finished {formatDateTime(batch.finishedAt)}</span>
          )}
        </div>
        <ProgressBar value={p.total ? done / p.total : 0} label={`${done} of ${p.total} rows processed`} />
        <dl className="qs-bulk__stats qs-bulk__stats--progress">
          <div>
            <dt>Sent</dt>
            <dd>{p.sent}</dd>
          </div>
          <div className={p.failed ? 'is-bad' : undefined}>
            <dt>Failed</dt>
            <dd>{p.failed}</dd>
          </div>
          <div>
            <dt>Waiting</dt>
            <dd>{p.pending}</dd>
          </div>
          <div>
            <dt>Cancelled</dt>
            <dd>{p.cancelled}</dd>
          </div>
        </dl>
      </Card>

      <div className="qs-bulk__detail">
        <RowsCard batch={batch} />
        <div className="qs-bulk__side">
          <Card title="Details">
            <KeyValueList
              items={[
                { label: 'Template', value: batch.templateTitle },
                { label: 'Started by', value: batch.createdBy.name },
                { label: 'Created', value: formatDateTime(batch.createdAt) },
                ...(batch.startedAt ? [{ label: 'Started', value: formatDateTime(batch.startedAt) }] : []),
                ...(batch.finishedAt ? [{ label: 'Finished', value: formatDateTime(batch.finishedAt) }] : []),
                { label: 'CSV file', value: `${batch.csv.filename ?? 'Uploaded data'} · ${plural(batch.csv.rows, 'row')}` },
                { label: 'CSV SHA-256', value: <HashText value={batch.csv.sha256} /> },
                { label: 'Email subject', value: batch.subject ?? <span className="qs-bulk__muted">The template’s subject</span> },
                ...(batch.message ? [{ label: 'Message', value: batch.message }] : []),
              ]}
            />
          </Card>
          <Card title="Activity">
            {batch.events.length ? (
              <Timeline items={[...batch.events].reverse().map(eventItem)} label="Bulk send activity" />
            ) : (
              <p className="qs-bulk__muted">No activity yet.</p>
            )}
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={cancelling}
        title="Cancel this bulk send?"
        body={`${p.pending ? `${plural(p.pending, 'envelope')} that haven’t gone out yet won’t be sent. ` : ''}${
          p.sent ? `The ${p.sent} already sent stay out for signature; void them from the envelope page if needed. ` : ''
        }This can’t be undone.`}
        confirmLabel="Cancel bulk send"
        cancelLabel="Keep sending"
        onConfirm={cancel}
        onCancel={() => setCancelling(false)}
      />
    </div>
  )
}

/** Why the batch stopped, and what to do about it. */
function StateNotice({ batch, canManage }: { batch: BulkSend; canManage: boolean }) {
  const { data: ent } = useEntitlements()
  const { session } = useSession()
  const waiting = plural(batch.progress.pending, 'envelope')
  if (batch.status === 'paused' && batch.pausedReason === 'quota_exceeded')
    return (
      <Notice
        tone="warning"
        title="Paused: this month’s envelope limit is reached"
        action={
          <LinkButton to={BILLING_PATH} size="sm">
            See plans
          </LinkButton>
        }
        className="qs-bulk__notice"
      >
        {waiting} are waiting. Upgrade your plan or wait until next month{canManage ? ', then resume' : ''}.
      </Notice>
    )
  if (batch.status === 'paused' && batch.pausedReason === 'send_blocked') {
    const own = batch.createdBy.id === session?.user.id
    return (
      <Notice
        tone="warning"
        title={own ? 'Paused: verify your email address' : `Paused: ${batch.createdBy.name} needs to verify their email address`}
        className="qs-bulk__notice"
      >
        {waiting} are waiting. They go out as{' '}
        {own
          ? 'you, so verify your email address first (check your inbox for the link)'
          : `${batch.createdBy.name}, who needs to verify their email address first`}
        {canManage ? ', then resume' : ''}.
      </Notice>
    )
  }
  if (batch.status === 'paused') {
    const hint = unlockHint('bulk_send', 'Bulk send', ent)
    return (
      <Notice
        tone="warning"
        title="Paused: bulk send isn’t in this workspace’s plan"
        action={
          <LinkButton to={hint.to} size="sm">
            {hint.linkLabel}
          </LinkButton>
        }
        className="qs-bulk__notice"
      >
        {hint.message} {waiting} are waiting{canManage ? '; resume after upgrading, or cancel them' : ''}.
      </Notice>
    )
  }
  if (batch.status === 'failed')
    return (
      <Notice tone="error" title="This bulk send stopped because of an error" className="qs-bulk__notice">
        {batch.failureReason ? `${batch.failureReason} ` : ''}Rows that weren’t sent were cancelled. Fix the cause, then start a new bulk send with the same file.
      </Notice>
    )
  if (batch.status === 'completed' && batch.progress.failed > 0)
    return (
      <Notice tone="warning" title={`${plural(batch.progress.failed, 'row')} couldn’t be sent`} className="qs-bulk__notice">
        The reason is shown next to each failed row below.
      </Notice>
    )
  return null
}

type RowFilter = 'all' | BulkSendRowStatus

function RowsCard({ batch }: { batch: BulkSend }) {
  const p = batch.progress
  const [filter, setFilter] = useState<RowFilter>('all')
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  useEffect(() => setCursors([undefined]), [filter])
  const page = cursors.length - 1

  // Keyed by the progress counts, so the table refreshes whenever the batch moves on.
  const version = `${batch.status}:${p.pending}:${p.sent}:${p.failed}:${p.cancelled}`
  const rows = useQuery({
    queryKey: [...bulkSendKey(batch.id), 'rows', filter, cursors[page], version],
    queryFn: () => listBulkSendRows(batch.id, { status: filter === 'all' ? undefined : filter, cursor: cursors[page], limit: ROWS_PAGE }),
    placeholderData: keepPreviousData,
  })

  const columns: Column<BulkSendRow>[] = [
    { key: 'row', header: 'Row', width: '72px', mobile: 'meta', cell: (r) => <span className="qs-bulk__num">{r.row}</span> },
    {
      key: 'recipients',
      header: 'Recipients',
      mobile: 'primary',
      cell: (r) => (
        <div className="qs-bulk__title-cell">
          <ul className="qs-bulk__people">
            {r.recipients.map((x) => (
              <li key={x.roleName}>
                {x.name} <span className="qs-bulk__muted">{x.email}</span>
              </li>
            ))}
          </ul>
          {r.title !== batch.templateTitle && <span className="qs-bulk__muted">{r.title}</span>}
        </div>
      ),
    },
    { key: 'status', header: 'Status', width: '130px', mobile: 'secondary', cell: (r) => <RowStatusBadge status={r.status} /> },
    {
      key: 'result',
      header: 'Result',
      width: '34%',
      cell: (r) => (
        <div className="qs-bulk__result">
          {r.error && <span className={r.status === 'failed' ? 'qs-bulk__error' : 'qs-bulk__muted'}>{r.error.message}</span>}
          {r.envelopeId ? (
            <Link to={envelopePath(r.envelopeId)} className="qs-bulk__link">
              {r.status === 'sent' ? 'View envelope' : 'View draft envelope'}
            </Link>
          ) : (
            !r.error && <span className="qs-bulk__muted">{r.status === 'cancelled' ? 'Not sent' : '—'}</span>
          )}
        </div>
      ),
    },
  ]

  const items = rows.data?.rows ?? []
  const hasNext = !!rows.data?.nextCursor
  const tabs: { value: RowFilter; label: string; count?: number }[] = [
    { value: 'all', label: 'All', count: p.total },
    { value: 'sent', label: 'Sent', count: p.sent },
    { value: 'failed', label: 'Failed', count: p.failed },
    { value: 'pending', label: 'Waiting', count: p.pending },
    { value: 'cancelled', label: 'Cancelled', count: p.cancelled },
  ]

  return (
    <section className="qs-bulk__rows" aria-labelledby="bulk-rows-title">
      <h2 id="bulk-rows-title" className="qs-bulk__subhead">
        Rows
      </h2>
      <Tabs
          variant="underline"
          label="Filter rows"
          value={filter}
          onChange={(v) => setFilter(v as RowFilter)}
        items={tabs.filter((t) => t.value === 'all' || t.value === filter || (t.count ?? 0) > 0)}
      />
      {rows.isError ? (
        <Notice tone="error">
          We couldn’t load the rows. {isApiClientError(rows.error) ? rows.error.message : ''}
        </Notice>
      ) : (
        <Table
          caption="Rows of this bulk send"
          columns={columns}
          rows={items}
          rowKey={(r) => r.id}
          loading={rows.isPending}
          skeletonRows={3}
          className={rows.isPlaceholderData ? 'is-stale' : undefined}
          empty={<p className="qs-bulk__muted qs-bulk__empty-rows">No rows here.</p>}
        />
      )}
      {(page > 0 || hasNext) && (
        <div className="qs-bulk__footer">
          <Pagination
            hasPrevious={page > 0}
            hasNext={hasNext}
            onPrevious={() => setCursors((c) => c.slice(0, -1))}
            onNext={() => rows.data?.nextCursor && setCursors((c) => [...c, rows.data!.nextCursor!])}
          />
        </div>
      )}
    </section>
  )
}
