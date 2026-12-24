import type { AnalyticsPendingEnvelope } from '@quillsign/core'
import { Link } from 'react-router'
import { envelopePath, formatDateTime, formatRelative, ProgressMeter, RecipientStatusChip, Table, type Column } from '../web'
import { formatDuration } from './format'

/** "Waiting longest": envelopes still out for signature, oldest first, each linking to its detail page. */
export function PendingList({ items, loading }: { items: AnalyticsPendingEnvelope[]; loading: boolean }) {
  const columns: Column<AnalyticsPendingEnvelope>[] = [
    {
      key: 'title',
      header: 'Envelope',
      mobile: 'primary',
      cell: (e) => (
        <span className="qs-an-who">
          <Link to={envelopePath(e.id)} className="qs-an-link">
            {e.title}
          </Link>
          <span className="qs-an-who__sub">From {e.sender.name || e.sender.email}</span>
        </span>
      ),
    },
    {
      key: 'waiting',
      header: 'Waiting on',
      width: '32%',
      cell: (e) =>
        e.waitingOn.length ? (
          <ul className="qs-an-waiting">
            {e.waitingOn.map((r) => (
              <li key={r.email} className="qs-an-waiting__item">
                <span className="qs-an-waiting__name" title={r.email}>
                  {r.name || r.email}
                </span>
                <RecipientStatusChip status={r.status} role="signer" />
              </li>
            ))}
          </ul>
        ) : (
          <span className="qs-an-none">No signer</span>
        ),
    },
    {
      key: 'progress',
      header: 'Signed',
      width: '136px',
      cell: (e) => <ProgressMeter done={e.signersSigned} total={e.signersTotal} />,
    },
    {
      key: 'age',
      header: 'Waiting for',
      align: 'end',
      width: '168px',
      mobile: 'secondary',
      cell: (e) => (
        <span className="qs-an-age">
          <time dateTime={e.sentAt} title={`Sent ${formatDateTime(e.sentAt)}`} className="qs-an-num">
            {formatDuration(e.ageMs)}
          </time>
          <span className="qs-an-who__sub">{e.lastViewedAt ? `Viewed ${formatRelative(e.lastViewedAt).replace(/^Just now$/, 'just now')}` : 'Not opened yet'}</span>
        </span>
      ),
    },
  ]
  return (
    <Table
      className="qs-an-fixed"
      caption="Envelopes waiting longest for signatures"
      columns={columns}
      rows={items}
      rowKey={(e) => e.id}
      loading={loading}
      skeletonRows={3}
      empty={<p className="qs-an-none">Nothing is waiting for a signature right now.</p>}
    />
  )
}
