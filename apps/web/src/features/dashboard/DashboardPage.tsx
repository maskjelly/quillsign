import { useEffect, useState } from 'react'
import type { EnvelopeSummary, ListEnvelopesQuery } from '@quillsign/core'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileCheck2, FilePenLine, FileText, FileX, Plus, RotateCw, Upload } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { editEnvelopePath, envelopePath, ROUTES } from '../../app/routes'
import { deleteEnvelope, isApiClientError, listEnvelopes, voidEnvelope } from '../../lib/api'
import { useEntitlements } from '../../lib/session'
import {
  AvatarGroup, Button, plural, ConfirmDialog, FilterChip, formatDate, formatDateTime, formatRelative, LinkButton, Notice, Pagination,
  SearchField, signerProgress, StatusBadge, Table, Tabs, Tooltip, useHotkey, useToast, type Column,
} from '../../ui'
import { EmptyEnvelopes } from './EmptyEnvelopes'
import { EnvelopeRowMenu, type RowAction } from './EnvelopeRowMenu'
import {
  DATE_RANGES, FILTERS, isDateRange, isFilter, isSender, PAGE_SIZE, rangeStart, SENDERS, viewOf,
  type ChipFilters, type FilterValue,
} from './filters'
import { envelopeListKey, envelopesKey, useEnvelopeCount } from './queries'
import { SignNowNotice } from './SignNowNotice'
import { useSignNow } from './signNow'
import './dashboard.css'

/** Envelopes list (DESIGN.md §5.5 + §1.4). Owner: v2-dashboard (#140). */
export default function DashboardPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const action = useEnvelopeCount('action_required')
  const waiting = useEnvelopeCount('waiting')
  const completed = useEnvelopeCount('completed')
  const drafts = useEnvelopeCount('drafts')
  const closed = useEnvelopeCount('closed')
  const all = useEnvelopeCount('all')
  const counts: Record<FilterValue, string | undefined> = {
    action: action.label, waiting: waiting.label, completed: completed.label, drafts: drafts.label, closed: closed.label, all: all.label,
  }
  const { signNow, signingId, problem, dismiss } = useSignNow()

  const statusParam = params.get('status')
  const q = params.get('q') ?? ''
  // Default view: Action required if non-empty, else All (decided once the count is known).
  const filter: FilterValue | null = isFilter(statusParam) ? statusParam : action.isLoading ? null : action.count ? 'action' : 'all'
  const sentParam = params.get('sent')
  const senderParam = params.get('sender')
  const chips: ChipFilters = { sent: isDateRange(sentParam) ? sentParam : null, sender: isSender(senderParam) ? senderParam : null }
  const chipsActive = !!(chips.sent || chips.sender)

  const setParam = (key: string, value: string | null, replace = false) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace },
    )

  const [search, setSearch] = useState(q)
  useEffect(() => setSearch(q), [q])
  useEffect(() => {
    if (search.trim() === q) return
    const t = window.setTimeout(() => setParam('q', search.trim() || null, true), 250)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setParam is recreated each render; q/search drive this
  }, [search, q])

  // "n" opens the composer (DESIGN.md §1.4.11); "/" is handled by the SearchField.
  useHotkey('n', () => navigate(ROUTES.newEnvelope))

  // Cursor stack for Previous/Next; reset whenever the filter, search or chips change.
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  useEffect(() => setCursors([undefined]), [filter, q, chips.sent, chips.sender])
  const page = cursors.length - 1

  const query: ListEnvelopesQuery | null = filter
    ? {
        view: viewOf(filter),
        q: q || undefined,
        cursor: cursors[page],
        limit: PAGE_SIZE,
        ...(chips.sent && { sentAfter: rangeStart(chips.sent).toISOString() }),
        ...(chips.sender && { sender: chips.sender }),
      }
    : null
  const list = useQuery({
    queryKey: envelopeListKey(query ?? {}),
    queryFn: () => listEnvelopes(query!),
    enabled: !!query,
    placeholderData: keepPreviousData,
  })

  const setFilter = (value: FilterValue) => setParam('status', value)

  const [pending, setPending] = useState<{ kind: RowAction; envelope: EnvelopeSummary } | null>(null)

  const confirmAction = async (reason: string) => {
    if (!pending) return
    const { kind, envelope } = pending
    if (kind === 'delete') await deleteEnvelope(envelope.id)
    else await voidEnvelope(envelope.id, { reason })
    setPending(null)
    toast({ tone: 'success', message: kind === 'delete' ? `Deleted “${envelope.title}”.` : `Voided “${envelope.title}”. Recipients were told.` })
    await client.invalidateQueries({ queryKey: envelopesKey })
  }

  const columns: Column<EnvelopeSummary>[] = [
    {
      key: 'title',
      header: 'Document',
      mobile: 'primary',
      className: 'qs-envs__c-title',
      cell: (e) => {
        const Icon = DOC_ICON[e.status] ?? FileText
        return (
          <div className="qs-envs__doc">
            <span className="qs-envs__fi" aria-hidden>
              <Icon size={16} strokeWidth={1.5} />
            </span>
            <div className="qs-envs__title-cell">
              <Link to={e.status === 'draft' ? editEnvelopePath(e.id) : envelopePath(e.id)} className="qs-envs__title" title={e.title || undefined}>
                {e.title || 'Untitled envelope'}
              </Link>
              <span className="qs-envs__to">{recipientLine(e)}</span>
            </div>
          </div>
        )
      },
    },
    {
      key: 'recipients',
      header: 'Recipients',
      width: '220px',
      mobile: 'meta',
      className: 'qs-envs__c-recipients',
      cell: (e) => {
        const p = signerProgress(e.recipients)
        if (e.recipients.length === 0) return <span className="qs-envs__none">No recipients yet</span>
        return (
          <div className="qs-envs__recipients">
            <AvatarGroup people={[...e.recipients].sort((a, b) => a.routingOrder - b.routingOrder)} max={3} />
            {p.total > 0 && e.status !== 'draft' && (
              <span className="qs-envs__prog" role="img" aria-label={`${p.done}/${p.total} signed`}>
                <span className="qs-envs__line">
                  <i style={{ width: `${Math.round((p.done / p.total) * 100)}%` }} />
                </span>
                <span aria-hidden>
                  {p.done} of {p.total}
                </span>
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'status',
      header: 'Status',
      width: '256px',
      mobile: 'secondary',
      className: 'qs-envs__c-status',
      cell: (e) => (
        <div className="qs-envs__status">
          <StatusBadge status={e.status} actionRequired={e.actionRequired} size="sm" className="qs-envs__st" />
          {e.status === 'sent' && e.actionRequired && (
            <Button size="sm" variant="secondary" loading={signingId === e.id} onClick={() => void signNow(e.id)}>
              Sign now
            </Button>
          )}
        </div>
      ),
    },
    {
      key: 'updated',
      header: 'Last activity',
      width: '128px',
      mobile: 'meta',
      className: 'qs-envs__c-updated',
      cell: (e) => (
        <Tooltip content={formatDateTime(e.updatedAt)}>
          <time dateTime={e.updatedAt} className="qs-envs__time">
            {formatRelative(e.updatedAt)}
          </time>
        </Tooltip>
      ),
    },
    {
      key: 'sender',
      header: 'Sender',
      width: '150px',
      mobile: 'hidden',
      className: 'qs-envs__c-sender',
      cell: (e) => <span className="qs-envs__sender">{e.sender?.name || e.sender?.email || '—'}</span>,
    },
    {
      key: 'menu',
      header: <span className="qs-visually-hidden">Actions</span>,
      width: '48px',
      align: 'end',
      mobile: 'secondary',
      className: 'qs-envs__c-menu',
      cell: (e) => <EnvelopeRowMenu envelope={e} onAction={(kind, envelope) => setPending({ kind, envelope })} />,
    },
  ]

  const items = list.data?.items ?? []
  const start = page * PAGE_SIZE + 1
  const hasNext = !!list.data?.nextCursor
  const loading = !filter || list.isPending
  // Nothing at all yet: the empty state teaches; metrics, tabs and filters would only be noise.
  const firstRun = filter === 'all' && !q && !search && !chipsActive && !loading && !list.isError && items.length === 0 && page === 0
  const resultLabel = loading || items.length === 0
    ? null
    : page === 0 && !hasNext
      ? plural(items.length, 'result')
      : `${start}–${start + items.length - 1}${hasNext ? '' : ` of ${start + items.length - 1}`}`

  return (
    <div className="qs-page qs-envs">
      <header className="qs-page__head qs-envs__head">
        <div>
          <h1 className="qs-page__title">Envelopes</h1>
          <p className="qs-page__lede">Everything you have sent for signature, and where it stands.</p>
        </div>
        {!firstRun && (
          <div className="qs-envs__acts">
            <LinkButton to={ROUTES.newEnvelope} leadingIcon={<Upload aria-hidden />} className="qs-envs__upload">
              Upload PDF
            </LinkButton>
            <LinkButton to={ROUTES.newEnvelope} variant="primary" leadingIcon={<Plus aria-hidden />} className="qs-envs__new" title="New envelope (N)">
              New envelope
            </LinkButton>
          </div>
        )}
      </header>

      <QuotaNotice />
      {problem && <SignNowNotice problem={problem} onDismiss={dismiss} onRetry={() => void signNow(problem.envelopeId)} className="qs-envs__notice" />}

      {!firstRun && (
        <div className="qs-envs__controls">
          <div className="qs-envs__tabs">
            <Tabs
              variant="underline"
              label="Filter envelopes by status"
              controls="envelope-list"
              value={filter ?? 'all'}
              onChange={setFilter}
              items={FILTERS.map((f) => ({
                value: f.value,
                label: f.label,
                count: counts[f.value],
              }))}
            />
          </div>

          <div className="qs-envs__toolbar">
            <SearchField
              className="qs-envs__search"
              value={search}
              onValueChange={setSearch}
              label="Search envelopes"
              placeholder="Search by title or recipient"
              shortcut
            />
            <div className="qs-envs__chips" role="group" aria-label="Filters">
              <FilterChip label="Date sent" options={[...DATE_RANGES]} value={chips.sent} onChange={(v) => setParam('sent', v)} />
              <FilterChip label="Sender" options={[...SENDERS]} value={chips.sender} onChange={(v) => setParam('sender', v)} />
              {chipsActive && (
                <Button
                  variant="link"
                  size="sm"
                  onClick={() =>
                    setParams((p) => {
                      const next = new URLSearchParams(p)
                      next.delete('sent')
                      next.delete('sender')
                      return next
                    })
                  }
                >
                  Clear filters
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      <div id="envelope-list" role={firstRun ? undefined : 'tabpanel'} aria-label={FILTERS.find((f) => f.value === filter)?.label ?? 'Envelopes'}>
        {list.isError ? (
          <Notice
            tone="error"
            title="We couldn’t load your envelopes"
            action={
              <Button size="sm" leadingIcon={<RotateCw aria-hidden />} onClick={() => void list.refetch()}>
                Try again
              </Button>
            }
          >
            {isApiClientError(list.error) && list.error.status === 0 ? list.error.message : 'Try again in a moment.'}
          </Notice>
        ) : (
          <Table
            caption="Envelopes"
            columns={columns}
            rows={items}
            rowKey={(e) => e.id}
            loading={loading}
            skeletonRows={6}
            onRowClick={(e) => navigate(e.status === 'draft' ? editEnvelopePath(e.id) : envelopePath(e.id))}
            empty={
              <EmptyEnvelopes
                filter={filter ?? 'all'}
                query={q}
                filtered={chipsActive}
                onClearSearch={() => setSearch('')}
                onClearFilters={() => {
                  setParam('sent', null)
                  setParam('sender', null)
                }}
              />
            }
            className={list.isPlaceholderData ? 'qs-envs__table is-stale' : 'qs-envs__table'}
          />
        )}
        {items.length > 0 && (
          <div className="qs-envs__footer" aria-live="polite">
            <Pagination
              hasPrevious={page > 0}
              hasNext={hasNext}
              onPrevious={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => list.data?.nextCursor && setCursors((c) => [...c, list.data!.nextCursor!])}
              rangeLabel={resultLabel ?? ''}
            />
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pending?.kind === 'delete'}
        title="Delete this draft?"
        body={`“${pending?.envelope.title ?? ''}” and its documents are removed. This can’t be undone.`}
        confirmLabel="Delete draft"
        onConfirm={confirmAction}
        onCancel={() => setPending(null)}
      />
      <ConfirmDialog
        open={pending?.kind === 'void'}
        title="Void this envelope?"
        body="Recipients can no longer open or sign it, and they’ll get an email saying it was voided. This can’t be undone."
        confirmLabel="Void envelope"
        reason={{ label: 'Reason', placeholder: 'Shown to recipients, e.g. “Sent the wrong version”', required: true }}
        onConfirm={confirmAction}
        onCancel={() => setPending(null)}
      />
    </div>
  )
}

const DOC_ICON: Partial<Record<EnvelopeSummary['status'], typeof FileText>> = {
  completed: FileCheck2,
  draft: FilePenLine,
  declined: FileX,
  voided: FileX,
  expired: FileX,
}

function recipientLine(e: EnvelopeSummary): string {
  if (e.recipients.length === 0) return 'No recipients yet'
  const names = [...e.recipients].sort((a, b) => a.routingOrder - b.routingOrder).map((r) => r.name || r.email)
  return `to ${names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ')}`
}

/** Free-plan soft limit (DESIGN.md §5.5). Never blocks viewing. */
function QuotaNotice() {
  const { data } = useEntitlements()
  const limit = data?.limits.envelopes_per_month
  if (!data || limit === null || limit === undefined) return null
  const used = data.usage.envelopes_per_month
  if (used < limit) return null
  const now = new Date()
  const reset = formatDate(new Date(now.getFullYear(), now.getMonth() + 1, 1))
  return (
    <Notice
      tone="warning"
      title="You’ve reached this month’s envelope limit"
      className="qs-envs__notice"
      action={
        <LinkButton to="/pricing" size="sm">
          See plans
        </LinkButton>
      }
    >
      You’ve sent {used} of {limit} envelopes this month. New envelopes will be saved as drafts until {reset}.
    </Notice>
  )
}
