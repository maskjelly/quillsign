import { useEffect, useState } from 'react'
import type { EnvelopeSummary, ListEnvelopesQuery } from '@quillsign/core'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RotateCw } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { editEnvelopePath, envelopePath, ROUTES } from '../../app/routes'
import { deleteEnvelope, getSignLink, isApiClientError, listEnvelopes, voidEnvelope } from '../../lib/api'
import { useEntitlements } from '../../lib/session'
import {
  AvatarGroup, Button, plural, ConfirmDialog, formatDate, formatDateTime, formatRelative, LinkButton, Notice, Pagination,
  ProgressMeter, SearchField, signerProgress, StatusBadge, Table, Tabs, useToast, type Column,
} from '../../ui'
import { EmptyEnvelopes } from './EmptyEnvelopes'
import { EnvelopeRowMenu, type RowAction } from './EnvelopeRowMenu'
import { FILTERS, isFilter, PAGE_SIZE, viewOf, type FilterValue } from './filters'
import { envelopeListKey, envelopesKey, useEnvelopeCount } from './queries'
import './dashboard.css'

/** Envelopes list (DESIGN.md §5.5). Owner: frontend-shell (#16, list part). */
export default function DashboardPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const action = useEnvelopeCount('action_required')
  const waiting = useEnvelopeCount('waiting')

  const statusParam = params.get('status')
  const q = params.get('q') ?? ''
  // Default view: Action required if non-empty, else All (decided once the count is known).
  const filter: FilterValue | null = isFilter(statusParam) ? statusParam : action.isLoading ? null : action.count ? 'action' : 'all'

  const [search, setSearch] = useState(q)
  useEffect(() => setSearch(q), [q])
  useEffect(() => {
    if (search.trim() === q) return
    const t = window.setTimeout(() => {
      setParams(
        (p) => {
          const next = new URLSearchParams(p)
          if (search.trim()) next.set('q', search.trim())
          else next.delete('q')
          return next
        },
        { replace: true },
      )
    }, 250)
    return () => window.clearTimeout(t)
  }, [search, q, setParams])

  // Cursor stack for Previous/Next; reset whenever the filter or search changes.
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  useEffect(() => setCursors([undefined]), [filter, q])
  const page = cursors.length - 1

  const query: ListEnvelopesQuery | null = filter
    ? { view: viewOf(filter), q: q || undefined, cursor: cursors[page], limit: PAGE_SIZE }
    : null
  const list = useQuery({
    queryKey: envelopeListKey(query ?? {}),
    queryFn: () => listEnvelopes(query!),
    enabled: !!query,
    placeholderData: keepPreviousData,
  })

  const setFilter = (value: FilterValue) =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      next.set('status', value)
      return next
    })

  const [pending, setPending] = useState<{ kind: RowAction; envelope: EnvelopeSummary } | null>(null)
  const [signingId, setSigningId] = useState<string | null>(null)

  const signNow = async (e: EnvelopeSummary) => {
    setSigningId(e.id)
    try {
      const { url } = await getSignLink(e.id)
      window.location.assign(url)
    } catch (err) {
      setSigningId(null)
      toast({
        tone: 'error',
        message: isApiClientError(err, 'not_your_turn') ? 'It isn’t your turn to sign this one yet.' : 'Couldn’t open the signing page. Try again.',
      })
      void client.invalidateQueries({ queryKey: envelopesKey })
    }
  }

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
        header: 'Title',
        mobile: 'primary',
        cell: (e) => (
          <div className="qs-envs__title-cell">
            <Link to={e.status === 'draft' ? editEnvelopePath(e.id) : envelopePath(e.id)} className="qs-envs__title">
              {e.title || 'Untitled envelope'}
            </Link>
            <span className="qs-envs__to">{recipientLine(e)}</span>
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        width: '210px',
        mobile: 'secondary',
        cell: (e) => (
          <div className="qs-envs__status">
            <StatusBadge status={e.status} actionRequired={e.actionRequired} />
            {e.status === 'sent' && e.actionRequired && (
              <Button size="sm" variant="secondary" loading={signingId === e.id} onClick={() => void signNow(e)}>
                Sign now
              </Button>
            )}
          </div>
        ),
      },
      {
        key: 'recipients',
        header: 'Recipients',
        width: '190px',
        cell: (e) => {
          const p = signerProgress(e.recipients)
          if (e.recipients.length === 0) return <span className="qs-envs__none">None yet</span>
          return (
            <div className="qs-envs__recipients">
              <AvatarGroup people={[...e.recipients].sort((a, b) => a.routingOrder - b.routingOrder)} />
              {p.total > 0 && e.status !== 'draft' && <ProgressMeter done={p.done} total={p.total} />}
            </div>
          )
        },
      },
      {
        key: 'updated',
        header: 'Updated',
        width: '120px',
        cell: (e) => (
          <time dateTime={e.updatedAt} title={formatDateTime(e.updatedAt)} className="qs-envs__time">
            {formatRelative(e.updatedAt)}
          </time>
        ),
      },
      {
        key: 'menu',
        header: <span className="qs-visually-hidden">Actions</span>,
        width: '52px',
        align: 'end',
        mobile: 'secondary',
        cell: (e) => <EnvelopeRowMenu envelope={e} onAction={(kind, envelope) => setPending({ kind, envelope })} />,
      },
  ]

  const items = list.data?.items ?? []
  const start = page * PAGE_SIZE + 1
  const hasNext = !!list.data?.nextCursor

  return (
    <div className="qs-page qs-envs">
      <header className="qs-page__head">
        <h1 className="qs-page__title">Envelopes</h1>
        <LinkButton to={ROUTES.newEnvelope} variant="primary" leadingIcon={<Plus aria-hidden />} className="qs-envs__new">
          New envelope
        </LinkButton>
      </header>

      <QuotaNotice />

      <div className="qs-envs__toolbar">
        <Tabs
          variant="pills"
          label="Filter envelopes"
          controls="envelope-list"
          value={filter ?? 'all'}
          onChange={setFilter}
          items={FILTERS.map((f) => ({
            value: f.value,
            label: f.label,
            count: f.value === 'action' ? action.label : f.value === 'waiting' ? waiting.label : undefined,
          }))}
        />
        <SearchField
          className="qs-envs__search"
          value={search}
          onValueChange={setSearch}
          label="Search envelopes"
          placeholder="Search by title or recipient"
          shortcut
        />
      </div>

      <div id="envelope-list" role="tabpanel" aria-label={FILTERS.find((f) => f.value === filter)?.label ?? 'Envelopes'}>
        {list.isError ? (
          <Notice
            tone="error"
            action={
              <Button size="sm" leadingIcon={<RotateCw aria-hidden />} onClick={() => void list.refetch()}>
                Try again
              </Button>
            }
          >
            We couldn’t load your envelopes. {isApiClientError(list.error) && list.error.status === 0 ? list.error.message : 'Try again in a moment.'}
          </Notice>
        ) : (
          <Table
            caption="Envelopes"
            columns={columns}
            rows={items}
            rowKey={(e) => e.id}
            loading={!filter || list.isPending}
            onRowClick={(e) => navigate(e.status === 'draft' ? editEnvelopePath(e.id) : envelopePath(e.id))}
            empty={<EmptyEnvelopes filter={filter ?? 'all'} query={q} onClearSearch={() => setSearch('')} />}
            className={list.isPlaceholderData ? 'is-stale' : undefined}
          />
        )}
        {items.length > 0 && (
          <div className="qs-envs__footer">
            <Pagination
              hasPrevious={page > 0}
              hasNext={hasNext}
              onPrevious={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => list.data?.nextCursor && setCursors((c) => [...c, list.data!.nextCursor!])}
              rangeLabel={page === 0 && !hasNext ? plural(items.length, 'envelope') : `${start}–${start + items.length - 1}${hasNext ? '' : ` of ${start + items.length - 1}`}`}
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

function recipientLine(e: EnvelopeSummary): string {
  if (e.recipients.length === 0) return 'No recipients yet'
  const names = [...e.recipients].sort((a, b) => a.routingOrder - b.routingOrder).map((r) => r.name || r.email)
  return `to ${names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')}`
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
      className="qs-envs__quota"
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
