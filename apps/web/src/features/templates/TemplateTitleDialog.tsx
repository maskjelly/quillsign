import { useState, type ReactNode } from 'react'
import { isApiClientError } from '../../lib/api'
import { useEntitlements } from '../../lib/session'
import { Button, Modal, Notice, TextField } from '../../ui'
import { isTemplateQuotaError, templateQuota } from './quota'
import { TemplateLimitNotice } from './TemplateLimitNotice'

interface Props {
  open: boolean
  heading: string
  description?: ReactNode
  initialTitle: string
  confirmLabel: string
  onSubmit: (title: string) => Promise<void>
  onClose: () => void
  children?: ReactNode
}

/** Small form dialog for a template title: create, rename, save an envelope as a template. State resets on every open. */
export function TemplateTitleDialog(props: Props) {
  return props.open ? <TitleDialog {...props} /> : null
}

function TitleDialog({
  heading,
  description,
  initialTitle,
  confirmLabel,
  onSubmit,
  onClose,
  children,
}: Props) {
  const ent = useEntitlements()
  const [title, setTitle] = useState(initialTitle)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [quotaHit, setQuotaHit] = useState(false)

  const submit = async () => {
    const t = title.trim()
    if (!t) {
      setError('Give the template a name.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSubmit(t)
    } catch (err) {
      if (isTemplateQuotaError(err)) {
        setQuotaHit(true)
        void ent.refetch()
      } else setError(isApiClientError(err) ? err.message : 'Couldn’t save the template. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const quota = templateQuota(ent.data)
  return (
    <Modal
      open
      onClose={onClose}
      title={heading}
      description={description}
      size="sm"
      busy={busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="qst-title-form" loading={busy} disabled={quotaHit}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id="qst-title-form"
        className="qst-dialog-form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {quotaHit && quota && <TemplateLimitNotice quota={{ ...quota, atLimit: true }} planName={ent.data?.plan.name} />}
        <TextField
          label="Template name"
          value={title}
          maxLength={200}
          autoFocus
          placeholder="e.g. Residential lease"
          error={error && !quotaHit ? error : undefined}
          onChange={(e) => setTitle(e.target.value)}
        />
        {children}
        {error && quotaHit && <Notice tone="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
