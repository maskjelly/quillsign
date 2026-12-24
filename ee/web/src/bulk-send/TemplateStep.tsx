import { useMemo, useState } from 'react'
import type { Template, TemplateSummary } from '@quillsign/core'
import { Download } from 'lucide-react'
import { Link } from 'react-router'
import { Button, Card, Checkbox, Notice, Select, Skeleton } from './community'
import { csvColumns, csvTemplateFilename, csvTemplateText, downloadCsv } from './csvTemplate'
import { TEMPLATES_PATH } from './paths'

export interface TemplateStepProps {
  templates: TemplateSummary[] | undefined
  templatesLoading: boolean
  templateId: string
  onTemplateId: (id: string) => void
  template: Template | undefined
  templateLoading: boolean
  templateError: string | null
}

/** Step 1: pick a template and download the CSV header row built from its roles and fields. */
export function TemplateStep({ templates, templatesLoading, templateId, onTemplateId, template, templateLoading, templateError }: TemplateStepProps) {
  const [accessCodes, setAccessCodes] = useState(false)
  const columns = useMemo(() => (template ? csvColumns(template, { accessCodes }) : []), [template, accessCodes])
  const noRoles = !!template && template.roles.length === 0

  return (
    <Card
      title="1. Choose a template"
      description="Every envelope in the batch uses this template’s documents, fields and recipient roles."
      className="qs-bulk__step"
    >
      {templatesLoading ? (
        <Skeleton height={36} radius={6} />
      ) : templates && templates.length === 0 ? (
        <Notice tone="info" title="You don’t have any templates yet.">
          Bulk send starts from a template. <Link to={TEMPLATES_PATH}>Create a template</Link> with the documents and roles you need, then come back.
        </Notice>
      ) : (
        <Select
          label="Template"
          value={templateId}
          onChange={(e) => onTemplateId(e.target.value)}
          options={[
            { value: '', label: 'Choose a template', disabled: true },
            ...(templates ?? []).map((t) => ({ value: t.id, label: t.title })),
          ]}
          fieldClassName="qs-bulk__select"
        />
      )}

      {templateId && templateLoading && <Skeleton height={120} radius={8} />}
      {templateError && <Notice tone="error">{templateError}</Notice>}
      {noRoles && (
        <Notice tone="warning" title="This template has no recipient roles.">
          Add at least one role in <Link to={TEMPLATES_PATH}>Templates</Link> so each row knows who to send to.
        </Notice>
      )}

      {template && !noRoles && (
        <div className="qs-bulk__columns">
          <div className="qs-bulk__columns-head">
            <h4 className="qs-bulk__subhead">Columns in your CSV</h4>
            <span className="qs-bulk__muted">One row per envelope. Headers are matched ignoring case and punctuation.</span>
          </div>
          <ul className="qs-bulk__collist">
            {columns.map((c) => (
              <li key={c.header}>
                <code className="qs-bulk__colname">{c.header}</code>
                <span className="qs-bulk__colhelp">{c.help}</span>
                <span className={c.required ? 'qs-bulk__req' : 'qs-bulk__opt'}>{c.required ? 'Required' : 'Optional'}</span>
              </li>
            ))}
          </ul>
          <div className="qs-bulk__columns-actions">
            <Checkbox
              label="Add access code columns"
              description="Recipients must enter their code before they can open the document."
              checked={accessCodes}
              onChange={(e) => setAccessCodes(e.target.checked)}
            />
            <Button
              leadingIcon={<Download aria-hidden />}
              onClick={() => downloadCsv(csvTemplateText(columns), csvTemplateFilename(template.title))}
            >
              Download CSV template
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}
