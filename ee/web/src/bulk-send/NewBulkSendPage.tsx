import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router'
import { bulkSendsKey, createBulkSend, getTemplate, listTemplates, validateBulkSend } from './api'
import { Breadcrumb, FeatureGate, isApiClientError, Stepper, useToast, type StepItem } from './community'
import { BULK_SENDS_PATH, bulkSendPath } from './paths'
import { SendPanel, quotaState, type SendDetails } from './SendPanel'
import { TemplateStep } from './TemplateStep'
import { checkCsvFile, UploadStep } from './UploadStep'
import { ValidationReport } from './ValidationReport'
import './bulk-send.css'

const errorText = (err: unknown, fallback: string) =>
  isApiClientError(err) ? err.message : err instanceof Error && err.message ? err.message : fallback

/** /bulk-sends/new[?templateId=]: template -> CSV -> validation report -> confirm & start (task #130). */
export default function NewBulkSendPage() {
  return (
    <div className="qs-page qs-bulk">
      <Breadcrumb items={[{ label: 'Bulk send', to: BULK_SENDS_PATH }, { label: 'New bulk send' }]} />
      <header className="qs-page__head qs-bulk__head">
        <div>
          <h1 className="qs-page__title">New bulk send</h1>
          <p className="qs-page__lede">Send a template to many people at once. Each row in your CSV becomes its own envelope.</p>
        </div>
      </header>
      <FeatureGate
        feature="bulk_send"
        title="Bulk send"
        description="Send one template to up to 500 people from a spreadsheet, with row-by-row checks before anything goes out."
      >
        <NewBulkSendFlow />
      </FeatureGate>
    </div>
  )
}

function NewBulkSendFlow() {
  const navigate = useNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const templateId = params.get('templateId') ?? ''
  const [file, setFile] = useState<{ file: File; version: number } | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)

  const templates = useQuery({ queryKey: ['templates', 'list'], queryFn: listTemplates })
  const template = useQuery({ queryKey: ['templates', 'detail', templateId], queryFn: () => getTemplate(templateId), enabled: !!templateId })
  const usable = !!template.data && template.data.roles.length > 0

  // Re-checked whenever the template or the file changes; nothing is stored server-side.
  const validation = useQuery({
    queryKey: [...bulkSendsKey, 'validate', templateId, file?.version],
    queryFn: () => validateBulkSend({ templateId, file: file!.file }),
    enabled: usable && !!file,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  })
  const report = file && validation.data ? validation.data : null

  const setTemplateId = (id: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        next.set('templateId', id)
        return next
      },
      { replace: true },
    )

  const takeFile = (f: File) => {
    const problem = checkCsvFile(f)
    setFileError(problem)
    if (!problem) setFile((prev) => ({ file: f, version: (prev?.version ?? 0) + 1 }))
  }

  const send = async (d: SendDetails) => {
    if (!file) return
    try {
      const batch = await createBulkSend({ templateId, file: file.file, title: d.title, subject: d.subject, message: d.message })
      void client.invalidateQueries({ queryKey: bulkSendsKey })
      toast({ tone: 'success', message: `Started “${batch.title}”.` })
      navigate(bulkSendPath(batch.id))
    } catch (err) {
      // 422: the file changed under us; 402: plan or quota. Re-check so the report matches the server.
      if (isApiClientError(err) && (err.code === 'validation_failed' || err.code === 'quota_exceeded')) void validation.refetch()
      throw new Error(errorText(err, 'Couldn’t start the bulk send. Try again.'), { cause: err })
    }
  }

  const uploadError = fileError ?? (validation.isError ? errorText(validation.error, 'Couldn’t check that file. Try again.') : null)
  const quotaOk = report ? quotaState(report).ok : true
  const steps: StepItem[] = [
    { label: 'Template', state: usable ? 'complete' : 'current' },
    // A report with problems sends the sender back to the upload step (a corrected file).
    { label: 'Upload CSV', state: !usable ? 'upcoming' : uploadError ? 'error' : report && report.errorCount === 0 ? 'complete' : 'current' },
    { label: 'Review', state: !report ? 'upcoming' : report.errorCount > 0 || !quotaOk ? 'error' : 'complete' },
    { label: 'Send', state: report && report.errorCount === 0 && quotaOk ? 'current' : 'upcoming' },
  ]

  return (
    <div className="qs-bulk__flow">
      <Stepper steps={steps} label="Bulk send steps" />
      <div className="qs-bulk__layout">
        <div className="qs-bulk__main">
          <TemplateStep
            templates={templates.data?.items}
            templatesLoading={templates.isPending}
            templateId={templateId}
            onTemplateId={setTemplateId}
            template={template.data}
            templateLoading={template.isPending && !!templateId}
            templateError={template.isError ? errorText(template.error, 'Couldn’t load that template.') : templates.isError ? 'Couldn’t load your templates. Reload the page to try again.' : null}
          />
          <UploadStep
            disabled={!usable}
            file={file?.file ?? null}
            error={uploadError}
            checking={validation.isFetching}
            onFile={takeFile}
            onClear={() => {
              setFile(null)
              setFileError(null)
            }}
          />
          {report && <ValidationReport validation={report} />}
        </div>
        <aside className="qs-bulk__aside" aria-label="Send">
          <SendPanel template={template.data} fileName={file?.file.name ?? null} validation={report} onSend={send} />
        </aside>
      </div>
    </div>
  )
}
