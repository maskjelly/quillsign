import { useState } from 'react'
import type { BulkSendSummary } from '@quillsign/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Layers, Plus, RotateCw } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { bulkSendsKey, listBulkSends } from './api'
import {
  Button, EmptyState, formatDateTime, formatRelative, isApiClientError, LinkButton, Notice, Pagination, PlanBadge, plural,
  ProgressMeter, Table, type Column,
} from './community'
import { BulkSendUpsell } from './BulkSendUpsell'
import { bulkSendPath, NEW_BULK_SEND_PATH } from './paths'
import { BatchStatusBadge, isRunning } from './status'
import { useBulkSendAccess } from './useBulkSendAccess'
import './bulk-send.css'

const PAGE_SIZE = 20

/** /bulk-sends: batches of the active workspace, newest first (task #130). Readable without the plan. */
export default function BulkSendListPage() {
  const navigate = useNavigate()
  const access = useBulkSendAccess()
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const page = cursors.length - 1

  const list = useQuery({
    queryKey: [...bulkSendsKey, 'list', cursors[page]],
    queryFn: () => listBulkSends(cursors[page], PAGE_SIZE),
    placeholderData: keepPreviousData,
    // Keep progress moving while any batch on this page is still sending.
    refetchInterval: (q) => (q.state.data?.items.some((b) => isRunning(b.status)) ? 3000 : false),
  })

  const items = list.data?.items ?? []
  const hasNext = !!list.data?.nextCursor
  const start = page * PAGE_SIZE + 1

  const columns: Column<BulkSendSummary>[] = [
    {
      key: 'title',
      header: 'Bulk send',
      mobile: 'primary',
      cell: (b) => (
        <div className="qs-bulk__title-cell">
          <Link to={bulkSendPath(b.id)} className="qs-bulk__title">
            {b.title}
          </Link>
          <span className="qs-bulk__muted">From “{b.templateTitle}” · by {b.createdBy.name}</span>
        </div>
      ),
    },
    { key: 'status', header: 'Status', width: '140px', mobile: 'secondary', cell: (b) => <BatchStatusBadge status={b.status} /> },
    {
      key: 'progress',
      header: 'Progress',
      width: '200px',
      cell: (b) => (
        <ProgressMeter
          done={b.progress.sent}
          total={b.progress.total}
          label={`${b.progress.sent} of ${plural(b.progress.total, 'envelope')} sent${b.progress.failed ? ` · ${b.progress.failed} failed` : ''}`}
        />
      ),
    },
    {
      key: 'created',
      header: 'Created',
      width: '120px',
      align: 'end',
      mobile: 'meta',
      cell: (b) => (
        <time dateTime={b.createdAt} title={formatDateTime(b.createdAt)} className="qs-bulk__time">
          {formatRelative(b.createdAt)}
        </time>
      ),
    },
  ]

  const showUpsell = !access.isLoading && !access.enabled

  return (
    <div className="qs-page qs-bulk">
      <header className="qs-page__head">
        <div>
          <h1 className="qs-page__title qs-bulk__heading">
            Bulk send <PlanBadge plan={access.plan} locked={!access.enabled} />
          </h1>
          <p className="qs-page__lede">Send one template to many people from a spreadsheet. Each row becomes its own envelope.</p>
        </div>
        {access.enabled && (
          <LinkButton to={NEW_BULK_SEND_PATH} variant="primary" leadingIcon={<Plus aria-hidden />}>
            New bulk send
          </LinkButton>
        )}
      </header>

      {showUpsell && <BulkSendUpsell />}

      {list.isError ? (
        <Notice
          tone="error"
          action={
            <Button size="sm" leadingIcon={<RotateCw aria-hidden />} onClick={() => void list.refetch()}>
              Try again
            </Button>
          }
        >
          We couldn’t load your bulk sends. {isApiClientError(list.error) && list.error.status === 0 ? list.error.message : 'Try again in a moment.'}
        </Notice>
      ) : (
        <>
          <Table
            caption="Bulk sends"
            columns={columns}
            rows={items}
            rowKey={(b) => b.id}
            loading={list.isPending}
            skeletonRows={4}
            onRowClick={(b) => navigate(bulkSendPath(b.id))}
            className={list.isPlaceholderData ? 'is-stale' : undefined}
            empty={
              <EmptyState
                icon={<Layers size={44} />}
                title="No bulk sends yet"
                description="Pick a template, upload a CSV with one row per recipient, and Quillsign sends each person their own envelope."
                action={
                  access.enabled ? (
                    <LinkButton to={NEW_BULK_SEND_PATH} variant="primary" leadingIcon={<Plus aria-hidden />}>
                      New bulk send
                    </LinkButton>
                  ) : undefined
                }
              />
            }
          />
          {items.length > 0 && (
            <div className="qs-bulk__footer">
              <Pagination
                hasPrevious={page > 0}
                hasNext={hasNext}
                onPrevious={() => setCursors((c) => c.slice(0, -1))}
                onNext={() => list.data?.nextCursor && setCursors((c) => [...c, list.data!.nextCursor!])}
                rangeLabel={
                  page === 0 && !hasNext
                    ? plural(items.length, 'bulk send')
                    : `${start}–${start + items.length - 1}${hasNext ? '' : ` of ${start + items.length - 1}`}`
                }
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}
