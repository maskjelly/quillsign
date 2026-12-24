import type { SignerView } from '@quillsign/core'
import { CircleCheck, Download, FileCheck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { ROUTES } from '../../../app/routes'
import { Button, LinkButton, Notice } from '../../../ui'
import { StateMessage } from '../components/StateMessage'
import type { SignerApi } from '../signerApi'
import { downloadOriginal } from '../workspace/usePdfs'

interface Props {
  view: SignerView
  api: SignerApi
  /** Just signed in this session (vs. opening the link again later). */
  justSigned: boolean
}

/** "You're all set" (DESIGN.md §5.8.7), also used for "already signed" and completed documents. */
export function DoneScreen({ view, api, justSigned }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const completed = view.envelope.status === 'completed'
  const { title } = view.envelope

  const downloadCopy = async () => {
    setBusy(true)
    setError(null)
    try {
      for (const d of view.documents) await downloadOriginal(api, d)
    } catch {
      setError("Couldn't download the document. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const heading = justSigned ? "You're all set" : completed ? 'This document is complete' : "You've already signed this document"
  const body = completed ? (
    justSigned ? (
      <>Everyone has signed <em>{title}</em>. The completed document is on its way to your inbox.</>
    ) : (
      <>Everyone has signed <em>{title}</em>. Download the signed document and its certificate of completion below.</>
    )
  ) : (
    <>
      {justSigned && <>You signed <em>{title}</em>. </>}When everyone has signed, we'll email the completed document to{' '}
      <strong>{view.recipient.email}</strong>.
    </>
  )

  const actions = (
    <>
      {view.downloads.completed ? (
        <LinkButton variant="secondary" size="lg" href={api.completedUrl} download leadingIcon={<Download size={18} aria-hidden />}>
          Download signed document
        </LinkButton>
      ) : view.documents.length > 0 ? (
        <Button variant="secondary" size="lg" leadingIcon={<Download size={18} aria-hidden />} loading={busy} onClick={() => void downloadCopy()}>
          Download a copy
        </Button>
      ) : null}
      {view.downloads.certificate && (
        <LinkButton variant="subtle" size="lg" href={api.certificateUrl} download leadingIcon={<FileCheck size={18} aria-hidden />}>
          Certificate of completion
        </LinkButton>
      )}
    </>
  )

  return (
    <StateMessage icon={<CircleCheck size={40} strokeWidth={1.6} />} tone="success" title={heading} large={justSigned} actions={actions}
      footer={
        justSigned && (
          <p className="qs-sg-state-aside">
            Have a PDF of your own to sign? Quillsign is free.{' '}
            <Link to={ROUTES.home} className="qs-sg-link">
              Try Quick Sign
            </Link>
          </p>
        )
      }>
      <p>{body}</p>
      {!view.downloads.completed && view.documents.length > 0 && (
        <p className="qs-sg-small">This copy is the document as it was sent. Signatures are added once everyone has signed.</p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </StateMessage>
  )
}
