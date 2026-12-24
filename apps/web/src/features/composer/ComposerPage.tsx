import { Link, Navigate, useParams } from 'react-router'
import { envelopePath } from '../../app/routes'
import { isApiClientError } from '../../lib/api'
import { Notice, Skeleton } from '../../ui'
import { useEnvelope } from '../envelope/queries'
import { Composer } from './Composer'
import './composer.css'

/** /envelopes/:id/edit — the builder for a draft. Non-draft envelopes go to their detail page. */
export default function ComposerPage() {
  const { id = '' } = useParams()
  const query = useEnvelope(id)

  if (query.isPending) return <ComposerSkeleton />
  if (query.isError) {
    const missing = isApiClientError(query.error) && query.error.status === 404
    return (
      <div className="qsc-load-error">
        <Notice tone="error" title={missing ? 'We couldn’t find that envelope' : 'Couldn’t load the envelope'}>
          {missing ? 'It may have been deleted, or it belongs to a workspace you’re not in.' : query.error.message}{' '}
          <Link to="/dashboard">Back to envelopes</Link>
        </Notice>
      </div>
    )
  }
  if (query.data.status !== 'draft') return <Navigate to={envelopePath(id)} replace />
  return <Composer key={id} envelope={query.data} />
}

function ComposerSkeleton() {
  return (
    <div className="qsc-composer" aria-busy="true" aria-label="Loading envelope">
      <header className="qsc-bar">
        <Skeleton width={220} height={20} />
      </header>
      <div className="qsc-body">
        <div className="qsc-step-page">
          <Skeleton width="60%" height={28} />
          <Skeleton height={160} radius={16} />
        </div>
      </div>
    </div>
  )
}
