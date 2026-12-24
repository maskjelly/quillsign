import type { OrgAuditEvent } from '@quillsign/core'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Download, KeyRound, ScrollText } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Button, EmptyState, formatDateTime, formatRelative, Menu, Notice, Table, Tooltip, type Column } from '../community'
import { errorText, PersonName, SettingsCard } from '../shared'
import { AuditFilterBar, type ActorOption } from './AuditFilterBar'
import { auditKeys, EMPTY_FILTERS, exportUrl, getAuditEventTypes, listAuditEvents, type AuditFilters } from './api'
import { ChainBrokenNotice, ChainStatusTag } from './ChainStatus'
import { EventDrawer, OutcomeTag } from './EventDrawer'
import { eventLabel, KNOWN_TYPES } from './labels'

const isFiltered = (f: AuditFilters) => f.types.length > 0 || !!f.outcome || f.actors.length > 0 || !!f.from || !!f.to || !!f.q.trim()

/** The event log: filters, compact table, drawer with the raw event, export, cursor paging. */
export function EventsCard({ live }: { live: boolean }) {
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_FILTERS)
  const [open, setOpen] = useState<OrgAuditEvent | null>(null)
  const seenActors = useRef(new Map<string, ActorOption>())

  const types = useQuery({ queryKey: auditKeys.types, queryFn: getAuditEventTypes, enabled: live, staleTime: Infinity })
  const list = useInfiniteQuery({
    queryKey: auditKeys.list(filters),
    queryFn: ({ pageParam }) => listAuditEvents(filters, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: live,
  })
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data])
  for (const e of rows) {
    const id = e.actor.userId ?? e.actor.apiKeyId
    if (id && !seenActors.current.has(id)) seenActors.current.set(id, { id, label: e.actor.label, kind: e.actor.type === 'api_key' ? 'api_key' : 'user' })
  }
  const actors = [...seenActors.current.values()].sort((a, b) => a.label.localeCompare(b.label))
  const onChange = useCallback((next: AuditFilters) => setFilters(next), [])
  const filtered = isFiltered(filters)

  const columns: Column<OrgAuditEvent>[] = [
    {
      key: 'event',
      header: 'Event',
      mobile: 'primary',
      cell: (e) => (
        <button type="button" className="qse-log__event" onClick={() => setOpen(e)}>
          <span className="qse-log__label">{eventLabel(e.type)}</span>
          <span className="qse-log__sub">{e.target?.label ?? e.type}</span>
        </button>
      ),
    },
    {
      key: 'actor',
      header: 'Actor',
      className: 'qse-col-actor',
      cell: (e) => (
        <span className="qse-log__actor">
          {e.actor.type === 'api_key' && <KeyRound size={14} aria-label="API key" className="qse-log__icon" />}
          <PersonName label={e.actor.label} />
        </span>
      ),
    },
    { key: 'outcome', header: 'Outcome', width: '116px', mobile: 'secondary', className: 'qse-col-outcome', cell: (e) => <OutcomeTag outcome={e.outcome} quiet /> },
    { key: 'ip', header: 'IP address', width: '132px', mobile: 'hidden', cell: (e) => <code className="qse-mono qse-muted">{e.ip ?? '—'}</code> },
    {
      key: 'time',
      header: 'Date',
      width: '120px',
      align: 'end',
      className: 'qse-nowrap qse-col-time',
      cell: (e) => (
        <Tooltip content={formatDateTime(e.occurredAt)}>
          <time dateTime={e.occurredAt} className="qse-tabular qse-muted">
            {formatRelative(e.occurredAt)}
          </time>
        </Tooltip>
      ),
    },
  ]

  const count = rows.length
  const more = !!list.hasNextPage
  const exportItems = (['csv', 'jsonl'] as const).map((format) => ({
    label: format === 'csv' ? 'CSV (spreadsheets)' : 'JSON Lines (SIEM, scripts)',
    href: exportUrl(filters, format),
    download: true,
  }))

  return (
    <SettingsCard
      id="audit-events"
      layout="stacked"
      flush
      title="Events"
      description="Sign-ins, member and permission changes, keys, policies and exports in this workspace. Each event is hash-chained to the one before it."
      actions={
        <>
          <ChainStatusTag live={live} />
          <Menu
            label="Export events"
            items={exportItems}
            trigger={
              <>
                <Download size={16} aria-hidden /> Export
              </>
            }
          />
        </>
      }
    >
      <ChainBrokenNotice live={live} />
      <AuditFilterBar filters={filters} onChange={onChange} types={types.data?.types ?? KNOWN_TYPES} actors={actors} disabled={!live} />
      {list.isError ? (
        <div className="qse-pad">
          <Notice tone="error" title="Couldn’t load the audit log">
            {errorText(list.error)}
          </Notice>
        </div>
      ) : (
        <Table
          caption="Audit log events"
          className="qse-log"
          columns={columns}
          rows={rows}
          rowKey={(e) => e.id}
          onRowClick={setOpen}
          loading={live && list.isPending}
          skeletonRows={8}
          empty={
            filtered ? (
              <EmptyState
                icon={<ScrollText size={24} aria-hidden />}
                title="No events match these filters"
                description="Try a wider date range or remove a filter."
                action={
                  <Button size="sm" variant="secondary" onClick={() => setFilters(EMPTY_FILTERS)}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<ScrollText size={24} aria-hidden />}
                title="No events yet"
                description="Events are recorded from the moment your plan includes the audit log. Sign-ins and settings changes will appear here."
              />
            )
          }
        />
      )}
      {count > 0 && (
        <div className="qse-log__foot">
          <span className="qse-tabular">
            {count.toLocaleString()} {count === 1 ? 'event' : 'events'}
            {more ? ' shown, more available' : filtered ? ' match' : ''}
          </span>
          {more && (
            <Button size="sm" variant="secondary" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              Load more
            </Button>
          )}
        </div>
      )}
      <EventDrawer
        event={open}
        onClose={() => setOpen(null)}
        onFilterActor={(e) => {
          const id = e.actor.userId ?? e.actor.apiKeyId
          if (id) setFilters({ ...EMPTY_FILTERS, actors: [id] })
          setOpen(null)
        }}
      />
    </SettingsCard>
  )
}
