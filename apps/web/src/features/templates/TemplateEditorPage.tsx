import { Link, useParams } from 'react-router'
import { ROUTES } from '../../app/routes'
import { isApiClientError } from '../../lib/api'
import { Notice, Skeleton } from '../../ui'
import { TemplateEditor } from './editor/TemplateEditor'
import { useTemplate } from './queries'
import '../composer/composer.css'

/** /templates/:id/edit — documents, roles and fields of a personal template. */
export default function TemplateEditorPage() {
  const { id = '' } = useParams()
  const query = useTemplate(id)

  if (query.isPending)
    return (
      <div className="qsc-composer" aria-busy="true" aria-label="Loading template">
        <header className="qsc-bar">
          <Skeleton width={220} height={20} />
        </header>
        <div className="qsc-body">
          <div className="qsc-step-page">
            <Skeleton width="60%" height={28} />
            <Skeleton height={160} radius={12} />
          </div>
        </div>
      </div>
    )
  if (query.isError) {
    const missing = isApiClientError(query.error) && query.error.status === 404
    return (
      <div className="qsc-load-error">
        <Notice tone="error" title={missing ? 'We couldn’t find that template' : 'Couldn’t load the template'}>
          {missing ? 'It may have been deleted. Templates are personal, so only the person who made one can open it.' : query.error.message}{' '}
          <Link to={ROUTES.templates}>Back to templates</Link>
        </Notice>
      </div>
    )
  }
  return <TemplateEditor key={id} template={query.data} />
}
