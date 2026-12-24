import { useState } from 'react'
import type { BulkSendValidation, Template } from '@quillsign/core'
import { Send } from 'lucide-react'
import { Button, Card, ConfirmDialog, KeyValueList, LinkButton, Notice, plural, Textarea, TextField } from './community'

export interface SendDetails {
  title: string
  subject: string
  message: string
}

export interface SendPanelProps {
  template: Template | undefined
  fileName: string | null
  validation: BulkSendValidation | null
  onSend: (details: SendDetails) => Promise<void>
}

const BILLING_PATH = '/settings/billing'

/** Envelopes left this month vs what the batch needs (each row = one envelope). */
export function quotaState(v: BulkSendValidation): { ok: boolean; line: string } {
  const { limit, remaining } = v.quota
  if (limit === null || remaining === null) return { ok: true, line: 'Your plan has no monthly envelope limit.' }
  const ok = v.validRowCount <= remaining
  const n = (x: number) => x.toLocaleString()
  return {
    ok,
    line: ok
      ? `${n(remaining)} of ${n(limit)} envelopes left this month, ${n(remaining - v.validRowCount)} after this batch.`
      : `This batch needs ${n(v.validRowCount)} envelopes but only ${n(remaining)} of ${n(limit)} are left this month.`,
  }
}

/** Step 4 (sticky on wide screens): batch details, quota preview, confirm & start. */
export function SendPanel({ template, fileName, validation, onSend }: SendPanelProps) {
  const [title, setTitle] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [confirming, setConfirming] = useState(false)

  const quota = validation ? quotaState(validation) : null
  const count = validation?.validRowCount ?? 0
  const ready = !!template && !!validation && validation.errorCount === 0 && count > 0 && !!quota?.ok
  const defaultTitle = template ? (validation ? `${template.title} (${plural(count, 'recipient')})` : template.title) : 'Bulk send'

  return (
    <Card title="4. Send" className="qs-bulk__send">
      <KeyValueList
        className="qs-bulk__summary"
        items={[
          { label: 'Template', value: template?.title ?? <span className="qs-bulk__muted">Not chosen</span> },
          { label: 'File', value: fileName ?? <span className="qs-bulk__muted">Not uploaded</span> },
          {
            label: 'Envelopes',
            value: validation ? <span className="qs-bulk__num">{validation.validRowCount}</span> : <span className="qs-bulk__muted">—</span>,
          },
        ]}
      />

      {quota &&
        (quota.ok ? (
          <p className="qs-bulk__quota">{quota.line}</p>
        ) : (
          <Notice
            tone="error"
            title="Not enough envelopes left this month"
            action={
              <LinkButton to={BILLING_PATH} size="sm">
                See plans
              </LinkButton>
            }
          >
            {quota.line} Upgrade, or remove rows and upload the file again.
          </Notice>
        ))}

      <div className="qs-bulk__fields">
        <TextField label="Bulk send name" placeholder={defaultTitle} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} hint="Only you and your team see this." />
        <TextField
          label="Email subject"
          placeholder={template?.subject || 'The template’s subject'}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          maxLength={200}
        />
        <Textarea
          label="Message"
          placeholder={template?.message || 'Optional note in every email'}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={3}
          maxLength={2000}
        />
      </div>

      <Button variant="primary" block disabled={!ready} leadingIcon={<Send aria-hidden />} onClick={() => setConfirming(true)}>
        {ready ? `Send ${plural(count, 'envelope')}` : 'Send envelopes'}
      </Button>
      {!ready && <p className="qs-bulk__muted qs-bulk__note">{hintFor(template, validation, quota?.ok ?? true)}</p>}

      <ConfirmDialog
        open={confirming}
        tone="primary"
        title={`Send ${plural(count, 'envelope')}?`}
        body={`Each person gets their own envelope from “${template?.title ?? ''}” by email, starting now. You can cancel while it’s sending; envelopes already sent stay out for signature.`}
        confirmLabel={`Send ${plural(count, 'envelope')}`}
        onCancel={() => setConfirming(false)}
        onConfirm={async () => {
          await onSend({ title, subject, message })
          setConfirming(false)
        }}
      />
    </Card>
  )
}

function hintFor(template: Template | undefined, v: BulkSendValidation | null, quotaOk: boolean): string {
  if (!template) return 'Choose a template to start.'
  if (!v) return 'Upload your CSV to check it.'
  if (v.errorCount > 0) return 'Fix the problems in the file first.'
  if (v.validRowCount === 0) return 'The file has no rows to send.'
  if (!quotaOk) return 'Not enough envelopes left this month.'
  return ''
}
