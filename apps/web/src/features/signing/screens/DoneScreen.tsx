import type { SignerView } from '@quillsign/core'
import { Archive, Check, Download, FileCheck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { ROUTES } from '../../../app/routes'
import { Button, formatDate, LinkButton, Notice } from '../../../ui'
import { StateMessage } from '../components/StateMessage'
import { useEmbedded } from '../embedded'
import { firstName } from '../model'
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
  const embedded = useEmbedded() // embedded sessions (ee): no link that leaves the page
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const completed = view.envelope.status === 'completed'
  const purged = !!view.filesPurgedAt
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
    purged ? (
      <>Everyone has signed <em>{title}</em>.</>
    ) : justSigned ? (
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

  // After a retention purge the files are gone (#162): no download buttons, say what happened instead.
  const canCopyOriginal = !purged && !view.downloads.completed && view.documents.length > 0
  const actions = purged ? null : (
    <>
      {view.downloads.completed ? (
        <LinkButton variant="primary" size="lg" href={api.completedUrl} download leadingIcon={<Download size={18} aria-hidden />}>
          Download signed document
        </LinkButton>
      ) : canCopyOriginal ? (
        <Button variant="secondary" size="lg" leadingIcon={<Download size={18} aria-hidden />} loading={busy} onClick={() => void downloadCopy()}>
          Download a copy
        </Button>
      ) : null}
      {view.downloads.certificate && (
        <LinkButton variant="secondary" size="lg" href={api.certificateUrl} download leadingIcon={<FileCheck size={18} aria-hidden />}>
          Certificate of completion
        </LinkButton>
      )}
    </>
  )

  return (
    <StateMessage
      icon={<Check size={28} strokeWidth={2.25} />}
      tone="success"
      title={heading}
      large={justSigned}
      actions={actions}
      note={canCopyOriginal && 'This copy is the document as it was sent. Signatures are added once everyone has signed.'}
      footer={
        // No Quillsign promotion inside a white-label workspace's flow (#166).
        justSigned && !embedded && !view.branding?.whiteLabel && (
          <p>
            Have a PDF of your own to sign? Quillsign is free.{' '}
            <Link to={ROUTES.home} className="qs-sg-link">
              Try Quick Sign
            </Link>
          </p>
        )
      }
    >
      <p>{body}</p>
      {purged && <FilesRemoved view={view} />}
      {error && <Notice tone="error">{error}</Notice>}
    </StateMessage>
  )
}

/** Retention deleted the stored files (decision commercial:retention): the record stays, the PDFs don't. */
function FilesRemoved({ view }: { view: SignerView }) {
  const sender = firstName(view.sender.name)
  return (
    <div className="qs-sg-purged" role="note">
      <span className="qs-sg-purged-icon" aria-hidden>
        <Archive size={16} />
      </span>
      <div>
        <p className="qs-sg-purged-title">Files no longer available</p>
        <p>
          The signed document and its certificate were deleted on {formatDate(view.filesPurgedAt)}, as set by{' '}
          {view.sender.name}'s document retention policy. If you need a copy, ask {sender} at{' '}
          <a className="qs-sg-link" href={`mailto:${view.sender.email}`}>
            {view.sender.email}
          </a>
          .
        </p>
      </div>
    </div>
  )
}
