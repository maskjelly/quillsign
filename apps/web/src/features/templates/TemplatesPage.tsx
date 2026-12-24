import type { TemplateSummary } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { FileText, Layers, LayoutTemplate, Pencil, Plus, RotateCw, Send, Trash, Type } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { editTemplatePath, templateUsePath } from '../../app/routes'
import { isApiClientError } from '../../lib/api'
import { entitlementsKey, useEntitlements, useFeature } from '../../lib/session'
import {
  Button, ConfirmDialog, EmptyState, formatDateTime, formatRelative, LinkButton, Menu, Notice, PlanBadge, plural, ProgressBar, Table, useToast, type Column,
} from '../../ui'
import { createTemplate, deleteTemplate, updateTemplate } from './api'
import { templatesKey, useTemplates } from './queries'
import { templateQuota } from './quota'
import { RoleChips } from './RoleChips'
import { TemplateLimitNotice } from './TemplateLimitNotice'
import { TemplateTitleDialog } from './TemplateTitleDialog'
import './templates.css'

/** Bulk send is ee (decision frontend:bulk-send-ui); community code can't import its newBulkSendPath, so the path is spelled out. */
const bulkSendPath = (templateId: string) => `/bulk-sends/new?templateId=${encodeURIComponent(templateId)}`

type Dialog = { kind: 'create' } | { kind: 'rename'; template: TemplateSummary } | { kind: 'delete'; template: TemplateSummary } | null

/** /templates — personal templates: list, plan usage, create / rename / delete, use. */
export default function TemplatesPage() {
  const list = useTemplates()
  const ent = useEntitlements()
  const bulk = useFeature('bulk_send')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [dialog, setDialog] = useState<Dialog>(null)

  const quota = templateQuota(ent.data)
  const items = list.data ?? []
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: templatesKey })
    void queryClient.invalidateQueries({ queryKey: entitlementsKey })
  }

  const columns: Column<TemplateSummary>[] = [
    {
      key: 'title',
      header: 'Template',
      mobile: 'primary',
      cell: (t) => (
        <div className="qst-doc">
          <span className="qst-fi" aria-hidden>
            <FileText size={16} strokeWidth={1.5} />
          </span>
          <div className="qst-title-cell">
            <Link to={editTemplatePath(t.id)} className="qst-title">
              {t.title}
            </Link>
            <span className="qst-sub">
              {t.documentCount ? `${plural(t.documentCount, 'document')} · ${plural(t.pageCount, 'page')}` : 'No documents yet'}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'roles',
      header: 'Roles',
      width: '36%',
      cell: (t) => (t.roles.length ? <RoleChips roles={t.roles} /> : <span className="qst-none">No roles yet</span>),
    },
    {
      key: 'updated',
      header: 'Updated',
      width: '120px',
      align: 'end',
      cell: (t) => (
        <time dateTime={t.updatedAt} title={formatDateTime(t.updatedAt)} className="qst-time">
          {formatRelative(t.updatedAt)}
        </time>
      ),
    },
    {
      key: 'actions',
      header: <span className="qs-visually-hidden">Actions</span>,
      width: '132px',
      align: 'end',
      mobile: 'secondary',
      cell: (t) => {
        const ready = t.documentCount > 0 && t.roles.length > 0
        return (
          <div className="qst-row-actions">
            {ready ? (
              <LinkButton size="sm" to={templateUsePath(t.id)}>
                Use
              </LinkButton>
            ) : (
              <LinkButton size="sm" to={editTemplatePath(t.id)} title="Add documents and roles to use this template">
                Finish
              </LinkButton>
            )}
            <Menu
              label={`Actions for ${t.title}`}
              align="end"
              items={[
                ...(ready
                  ? [
                      { label: 'Use template', icon: <Send size={15} aria-hidden />, to: templateUsePath(t.id) },
                      bulk.enabled
                        ? { label: 'Send in bulk', icon: <Layers size={15} aria-hidden />, to: bulkSendPath(t.id) }
                        : {
                            label: 'Send in bulk',
                            icon: <Layers size={15} aria-hidden />,
                            disabled: true,
                            title: `Bulk send is available on ${bulk.unlockPlan}`,
                            trailing: <PlanBadge plan={bulk.unlockPlan} />,
                          },
                    ]
                  : []),
                { label: 'Edit', icon: <Pencil size={15} aria-hidden />, to: editTemplatePath(t.id) },
                { label: 'Rename…', icon: <Type size={15} aria-hidden />, onSelect: () => setDialog({ kind: 'rename', template: t }) },
                { label: 'Delete…', icon: <Trash size={15} aria-hidden />, tone: 'danger', onSelect: () => setDialog({ kind: 'delete', template: t }) },
              ]}
            />
          </div>
        )
      },
    },
  ]

  return (
    <div className="qs-page qst-page">
      <header className="qs-page__head">
        <div>
          <h1 className="qs-page__title">Templates</h1>
          <p className="qs-page__lede">Documents you send often, with their roles and fields already placed.</p>
        </div>
        <Button variant="primary" leadingIcon={<Plus aria-hidden />} disabled={!!quota?.atLimit} onClick={() => setDialog({ kind: 'create' })}>
          New template
        </Button>
      </header>

      {quota && quota.limit !== null && (
        <div className="qst-usage">
          <div className="qst-usage-text">
            <strong className="qs-tabular">
              {quota.used} of {quota.limit}
            </strong>{' '}
            templates on {ent.data?.plan.name ?? 'your plan'}
          </div>
          <ProgressBar value={quota.limit ? Math.min(1, quota.used / quota.limit) : 1} label="Templates used" />
        </div>
      )}
      {quota?.atLimit && <TemplateLimitNotice quota={quota} planName={ent.data?.plan.name} className="qst-limit" />}

      {list.isError ? (
        <Notice
          tone="error"
          action={
            <Button size="sm" leadingIcon={<RotateCw aria-hidden />} onClick={() => void list.refetch()}>
              Try again
            </Button>
          }
        >
          We couldn’t load your templates. {isApiClientError(list.error) && list.error.status === 0 ? list.error.message : 'Try again in a moment.'}
        </Notice>
      ) : (
        <Table
          caption="Templates"
          className="qst-table"
          columns={columns}
          rows={items}
          rowKey={(t) => t.id}
          loading={list.isPending}
          skeletonRows={3}
          onRowClick={(t) => navigate(editTemplatePath(t.id))}
          empty={
            <EmptyState
              icon={<LayoutTemplate />}
              title="No templates yet"
              description="Save a lease, an NDA or an onboarding pack once, with roles like Client or Landlord and their fields. Then start a new envelope from it in seconds."
              action={
                <Button variant="primary" leadingIcon={<Plus aria-hidden />} onClick={() => setDialog({ kind: 'create' })}>
                  New template
                </Button>
              }
            />
          }
        />
      )}

      <TemplateTitleDialog
        open={dialog?.kind === 'create'}
        heading="New template"
        description="Next you’ll add the documents, the roles that sign them, and their fields."
        initialTitle=""
        confirmLabel="Create template"
        onClose={() => setDialog(null)}
        onSubmit={async (title) => {
          const tpl = await createTemplate({ title })
          refresh()
          setDialog(null)
          navigate(editTemplatePath(tpl.id))
        }}
      />
      <TemplateTitleDialog
        open={dialog?.kind === 'rename'}
        heading="Rename template"
        initialTitle={dialog?.kind === 'rename' ? dialog.template.title : ''}
        confirmLabel="Rename"
        onClose={() => setDialog(null)}
        onSubmit={async (title) => {
          if (dialog?.kind !== 'rename') return
          await updateTemplate(dialog.template.id, { title })
          refresh()
          setDialog(null)
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        title={`Delete “${dialog?.kind === 'delete' ? dialog.template.title : ''}”?`}
        body="Envelopes you already started from it aren’t affected. This can’t be undone."
        confirmLabel="Delete template"
        tone="danger"
        onCancel={() => setDialog(null)}
        onConfirm={async () => {
          if (dialog?.kind !== 'delete') return
          const t = dialog.template
          await deleteTemplate(t.id)
          refresh()
          setDialog(null)
          toast({ message: `Deleted “${t.title}”`, tone: 'success' })
        }}
      />
    </div>
  )
}
