import { useState } from 'react'
import type { WebhookDelivery, WebhookDeliveryStatus, WebhookEndpoint } from '@quillsign/core'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Inbox, RotateCw } from 'lucide-react'
import { isApiClientError } from '../../../lib/api'
import { Button, formatDateTime, formatRelative, Modal, Notice, Pagination, Skeleton, Table, Tabs, useToast } from '../../../ui'
import { CodeBlock } from '../devkit'
import { SettingsCard } from '../kit'
import { deliveriesKey, getDelivery, listDeliveries, retryDelivery } from './api'
import { eventLabel } from './events'
import { DeliveryStatus } from './status'

type Filter = 'all' | WebhookDeliveryStatus
const PAGE = 20

/** Recent deliveries of one endpoint: status filter, cursor pages, detail with request/response and Resend. */
export function DeliveryLog({ endpoint, canMutate }: { endpoint: WebhookEndpoint; canMutate: boolean }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const [open, setOpen] = useState<WebhookDelivery | null>(null)
  const cursor = cursors[cursors.length - 1]
  const status = filter === 'all' ? undefined : filter
  const query = useQuery({
    queryKey: [...deliveriesKey(endpoint.id), status ?? 'all', cursor ?? ''],
    queryFn: () => listDeliveries(endpoint.id, { limit: PAGE, cursor, status }),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.items.some((d) => d.status === 'pending') ? 5000 : false),
  })
  const items = query.data?.items ?? []
  const page = cursors.length

  return (
    <SettingsCard
      layout="stacked"
      id="deliveries"
      title="Recent deliveries"
      description="Every attempt is signed and retried up to 8 times over about two days until your endpoint answers with a 2xx."
      actions={
        <Button size="sm" variant="subtle" leadingIcon={<RotateCw aria-hidden />} onClick={() => void query.refetch()} loading={query.isFetching && !query.isPending}>
          Refresh
        </Button>
      }
      flush
    >
      <div className="qs-set-filterbar">
        <Tabs
          variant="pills"
          label="Delivery status"
          value={filter}
          onChange={(v) => {
            setFilter(v)
            setCursors([undefined])
          }}
          items={[
            { value: 'all', label: 'All' },
            { value: 'succeeded', label: 'Succeeded' },
            { value: 'failed', label: 'Failed' },
            { value: 'pending', label: 'Pending' },
          ]}
        />
      </div>
      {query.isError ? (
        <div className="qs-set-card__body">
          <Notice tone="error" action={<Button size="sm" onClick={() => void query.refetch()}>Try again</Button>}>
            We couldn’t load deliveries.
          </Notice>
        </div>
      ) : (
        <Table
          caption={`Deliveries to ${endpoint.url}`}
          loading={query.isPending}
          skeletonRows={4}
          rows={items}
          rowKey={(d) => d.id}
          onRowClick={(d) => setOpen(d)}
          className="qs-set-deliveries"
          empty={
            <div className="qs-set-empty">
              <Inbox aria-hidden />
              <strong>{filter === 'all' ? 'No deliveries yet' : `No ${filter} deliveries`}</strong>
              <p>{filter === 'all' ? 'Send a test event, or wait for the next envelope event you subscribed to.' : 'Try another filter.'}</p>
            </div>
          }
          columns={[
            { key: 'status', header: 'Status', width: '150px', mobile: 'secondary', cell: (d) => <DeliveryStatus d={d} /> },
            {
              key: 'event',
              header: 'Event',
              mobile: 'primary',
              cell: (d) => (
                <span className="qs-set-person__text">
                  <strong>{eventLabel(d.eventType)}</strong>
                  <small className="qs-set-mono">{d.eventType}</small>
                </span>
              ),
            },
            { key: 'attempts', header: 'Attempts', width: '90px', align: 'end', mobile: 'meta', cell: (d) => <span className="qs-set-num">{d.attempts}</span> },
            {
              key: 'duration',
              header: 'Time',
              width: '80px',
              align: 'end',
              mobile: 'hidden',
              cell: (d) => <span className="qs-set-num qs-set-muted">{d.durationMs !== null ? `${d.durationMs}\u00a0ms` : '—'}</span>,
            },
            {
              key: 'when',
              header: 'Created',
              width: '130px',
              align: 'end',
              mobile: 'meta',
              cell: (d) => (
                <span className="qs-set-num qs-set-muted" title={formatDateTime(d.createdAt)}>
                  {formatRelative(d.createdAt)}
                </span>
              ),
            },
          ]}
        />
      )}
      {(page > 1 || query.data?.nextCursor) && (
        <div className="qs-set-pager">
          <Pagination
            hasPrevious={page > 1}
            hasNext={!!query.data?.nextCursor}
            onPrevious={() => setCursors((c) => c.slice(0, -1))}
            onNext={() => query.data?.nextCursor && setCursors((c) => [...c, query.data!.nextCursor!])}
            rangeLabel={`Page ${page}`}
          />
        </div>
      )}
      <DeliveryDetail endpoint={endpoint} delivery={open} canMutate={canMutate} onClose={() => setOpen(null)} />
    </SettingsCard>
  )
}

function DeliveryDetail({ endpoint, delivery, canMutate, onClose }: { endpoint: WebhookEndpoint; delivery: WebhookDelivery | null; canMutate: boolean; onClose: () => void }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const detail = useQuery({
    queryKey: [...deliveriesKey(endpoint.id), 'detail', delivery?.id ?? ''],
    queryFn: () => getDelivery(endpoint.id, delivery!.id),
    enabled: !!delivery,
  })
  const d = detail.data ?? delivery

  const resend = async () => {
    if (!delivery) return
    setBusy(true)
    try {
      const next = await retryDelivery(endpoint.id, delivery.id)
      client.setQueryData([...deliveriesKey(endpoint.id), 'detail', delivery.id], next)
      toast({ tone: 'success', message: 'Queued to resend. It goes out within a few seconds.' })
      await client.invalidateQueries({ queryKey: deliveriesKey(endpoint.id) })
    } catch (err) {
      toast({ tone: 'error', message: isApiClientError(err, 'feature_locked') ? 'Resending needs a plan with webhooks.' : isApiClientError(err) ? err.message : 'Couldn’t resend. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={!!delivery}
      onClose={onClose}
      size="lg"
      title={d ? eventLabel(d.eventType) : 'Delivery'}
      description={d ? <span className="qs-set-mono">{d.id}</span> : undefined}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {canMutate && d?.status !== 'pending' && (
            <Button variant="primary" leadingIcon={<RotateCw aria-hidden />} onClick={() => void resend()} loading={busy}>
              Resend
            </Button>
          )}
        </>
      }
    >
      {d && (
        <div className="qs-stack">
          <dl className="qs-set-kv qs-set-kv--grid">
            <dt>Status</dt>
            <dd>
              <DeliveryStatus d={d} />
            </dd>
            <dt>Event ID</dt>
            <dd className="qs-set-mono">{d.eventId}</dd>
            <dt>Attempts</dt>
            <dd className="qs-set-num">
              {d.attempts}
              {d.nextAttemptAt ? ` · next ${formatRelative(d.nextAttemptAt)}` : ''}
            </dd>
            <dt>Last attempt</dt>
            <dd className="qs-set-num">{d.lastAttemptAt ? `${formatDateTime(d.lastAttemptAt)}${d.durationMs !== null ? ` · ${d.durationMs} ms` : ''}` : 'Not yet'}</dd>
            {d.error && (
              <>
                <dt>Error</dt>
                <dd className="qs-set-mono">{d.error}</dd>
              </>
            )}
          </dl>
          {detail.isPending ? (
            <Skeleton height={180} radius={6} />
          ) : detail.isError ? (
            <Notice tone="error">We couldn’t load the request and response.</Notice>
          ) : (
            <div className="qs-set-reqres">
              <CodeBlock label="Request body" value={detail.data.requestBody} />
              <CodeBlock
                label={detail.data.responseStatus ? `Response · HTTP ${detail.data.responseStatus}` : 'Response'}
                value={detail.data.responseBody}
                empty={detail.data.responseStatus ? 'Empty body.' : 'No response was received.'}
              />
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
