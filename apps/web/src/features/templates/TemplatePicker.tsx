import { ChevronRight, LayoutTemplate } from 'lucide-react'
import { useNavigate } from 'react-router'
import { ROUTES, templateUsePath } from '../../app/routes'
import { EmptyState, LinkButton, Modal, Notice, plural, Skeleton } from '../../ui'
import { useTemplates } from './queries'
import { RoleChips } from './RoleChips'
import './templates.css'

/** "Use a template" from /envelopes/new: pick one of your ready templates, then assign people to its roles. */
export function TemplatePicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const list = useTemplates()
  const navigate = useNavigate()
  const ready = (list.data ?? []).filter((t) => t.documentCount > 0 && t.roles.length > 0)
  const unfinished = (list.data?.length ?? 0) - ready.length

  return (
    <Modal open={open} onClose={onClose} title="Use a template" description="Start from documents with roles and fields already placed." size="md">
      {list.isPending ? (
        <div className="qst-pick-list">
          <Skeleton height={56} radius={8} />
          <Skeleton height={56} radius={8} />
        </div>
      ) : list.isError ? (
        <Notice tone="error">We couldn’t load your templates. Try again in a moment.</Notice>
      ) : ready.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate />}
          title={unfinished ? 'None of your templates is ready yet' : 'No templates yet'}
          description={unfinished ? 'A template needs at least one document and one role.' : 'Save a document you send often as a template, with its roles and fields.'}
          action={
            <LinkButton variant="primary" to={ROUTES.templates}>
              Go to templates
            </LinkButton>
          }
        />
      ) : (
        <ul className="qst-pick-list" aria-label="Templates">
          {ready.map((t) => (
            <li key={t.id}>
              <button type="button" className="qst-pick" onClick={() => navigate(templateUsePath(t.id))}>
                <span className="qst-pick-text">
                  <strong>{t.title}</strong>
                  <span>
                    {plural(t.documentCount, 'document')} · {plural(t.pageCount, 'page')}
                  </span>
                </span>
                <RoleChips roles={t.roles} />
                <ChevronRight size={16} className="qst-pick-chevron" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
