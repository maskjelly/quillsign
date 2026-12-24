import type { DocumentInfo } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, CircleAlert, FileText, RotateCcw, Trash, X } from 'lucide-react'
import { useState } from 'react'
import { deleteDocument, documentPreviewUrl, isApiClientError, updateDocument } from '../../../lib/api'
import { openPdf } from '../../../lib/pdf'
import { Button, ConfirmDialog, Dropzone, IconButton, Notice, plural, Spinner } from '../../../ui'
import type { ComposerStore } from '../store'
import { checkFile, middleTruncate, rebuildLockedPdf, UploadError, uploadPdf } from '../upload'
import { StepHead } from './StepHead'

interface PendingUpload {
  key: string
  filename: string
  bytes: Uint8Array | null
  state: 'uploading' | 'rebuilding' | 'error'
  error?: UploadError
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** Step 1 — Documents (DESIGN.md §5.6): panel dropzone + file chips (reorder, remove, inline errors). */
export function DocumentsStep({ store, documents }: { store: ComposerStore; documents: DocumentInfo[] }) {
  const envelopeId = store.draft.envelopeId
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<PendingUpload[]>([])
  const [busyDoc, setBusyDoc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<DocumentInfo | null>(null)

  const patch = (key: string, p: Partial<PendingUpload> | null) =>
    setPending((list) => (p ? list.map((u) => (u.key === key ? { ...u, ...p } : u)) : list.filter((u) => u.key !== key)))

  const send = async (key: string, filename: string, bytes: Uint8Array) => {
    try {
      const doc = await uploadPdf(envelopeId, bytes, filename)
      // Seed the viewer cache with the bytes we already have, so the Fields step opens instantly.
      void openPdf(bytes).then((pdf) => queryClient.setQueryData(['pdf', documentPreviewUrl(envelopeId, doc.id)], pdf), () => undefined)
      store.applyDocuments({ documents: [...store.draft.documents, doc] })
      patch(key, null)
    } catch (err) {
      patch(key, { state: 'error', error: err instanceof UploadError ? err : new UploadError('other', 'Couldn’t upload that file.') })
    }
  }

  const addFiles = (files: File[]) => {
    for (const file of files) {
      const key = crypto.randomUUID()
      const bad = checkFile(file)
      if (bad) {
        setPending((l) => [...l, { key, filename: file.name, bytes: null, state: 'error', error: bad }])
        continue
      }
      setPending((l) => [...l, { key, filename: file.name, bytes: null, state: 'uploading' }])
      void file.arrayBuffer().then((buf) => {
        const bytes = new Uint8Array(buf)
        patch(key, { bytes })
        return send(key, file.name, bytes)
      })
    }
  }

  const rebuild = async (u: PendingUpload) => {
    if (!u.bytes) return
    patch(u.key, { state: 'rebuilding', error: undefined })
    try {
      const rebuilt = await rebuildLockedPdf(u.bytes)
      patch(u.key, { state: 'uploading', bytes: rebuilt })
      await send(u.key, u.filename, rebuilt)
    } catch {
      patch(u.key, { state: 'error', error: new UploadError('invalid', 'Couldn’t rebuild this PDF. Try exporting it again from the app that made it.') })
    }
  }

  const remove = async (doc: DocumentInfo) => {
    setBusyDoc(doc.id)
    setError(null)
    try {
      await store.flush().catch(() => undefined)
      store.applyDocuments(await deleteDocument(envelopeId, doc.id))
    } catch (err) {
      setError(isApiClientError(err) ? err.message : 'Couldn’t remove that document.')
    } finally {
      setBusyDoc(null)
    }
  }

  const move = async (doc: DocumentInfo, delta: number) => {
    setBusyDoc(doc.id)
    setError(null)
    try {
      store.applyDocuments(await updateDocument(envelopeId, doc.id, { position: doc.position + delta }))
    } catch (err) {
      setError(isApiClientError(err) ? err.message : 'Couldn’t reorder the documents.')
    } finally {
      setBusyDoc(null)
    }
  }

  const fieldsOn = (docId: string) => store.draft.fields.filter((f) => f.documentId === docId).length
  const uploading = pending.some((u) => u.state !== 'error')

  return (
    <div className="qsc-step-page qsc-documents">
      <StepHead index={0} title="Add the documents to sign" lede="Upload one or more PDFs. They’re sent together, in this order." />

      <Dropzone
        variant={documents.length ? 'compact' : 'panel'}
        multiple
        className="qsc-dropzone"
        onFiles={addFiles}
        title={documents.length ? 'Add another PDF' : 'Drop a PDF here'}
        hint="or click to choose a file · PDF, up to 25 MB"
      />

      {error && (
        <Notice tone="error" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}

      {(documents.length > 0 || pending.length > 0) && (
        <ul className="qsc-file-list" aria-label="Documents">
          {documents.map((doc, i) => {
            const fieldCount = fieldsOn(doc.id)
            return (
              <li key={doc.id} className="qsc-file">
                <span className="qsc-icon-well" aria-hidden>
                  <FileText size={16} />
                </span>
                <div className="qsc-file-text">
                  <strong title={doc.filename}>{middleTruncate(doc.filename)}</strong>
                  <span>
                    {plural(doc.pageCount, 'page')} · {formatSize(doc.sizeBytes)}
                    {fieldCount > 0 && ` · ${plural(fieldCount, 'field')}`}
                  </span>
                </div>
                {busyDoc === doc.id && <Spinner label="Working" />}
                {documents.length > 1 && (
                  <>
                    <IconButton label={`Move ${doc.filename} up`} disabled={i === 0 || !!busyDoc} onClick={() => void move(doc, -1)}>
                      <ArrowUp size={16} aria-hidden />
                    </IconButton>
                    <IconButton label={`Move ${doc.filename} down`} disabled={i === documents.length - 1 || !!busyDoc} onClick={() => void move(doc, 1)}>
                      <ArrowDown size={16} aria-hidden />
                    </IconButton>
                  </>
                )}
                <IconButton label={`Remove ${doc.filename}`} disabled={!!busyDoc} onClick={() => (fieldCount ? setConfirmRemove(doc) : void remove(doc))}>
                  <Trash size={16} aria-hidden />
                </IconButton>
              </li>
            )
          })}
          {pending.map((u) => (
            <li key={u.key} className={`qsc-file${u.state === 'error' ? ' has-error' : ''}`}>
              <span className={`qsc-icon-well${u.state === 'error' ? ' is-danger' : ''}`} aria-hidden>
                {u.state === 'error' ? <CircleAlert size={16} /> : <Spinner size={16} />}
              </span>
              <div className="qsc-file-text">
                <strong title={u.filename}>{u.filename}</strong>
                {u.state === 'error' ? (
                  <span className="qsc-file-error" role="alert">
                    {u.error?.message}
                  </span>
                ) : (
                  <span className="qsc-file-progress">
                    {u.state === 'rebuilding' ? 'Rebuilding from page images…' : 'Uploading…'}
                    <span className="qsc-indeterminate" aria-hidden />
                  </span>
                )}
                {u.state === 'error' && u.error?.kind === 'encrypted' && u.bytes && (
                  <Button size="sm" leadingIcon={<RotateCcw size={14} aria-hidden />} onClick={() => void rebuild(u)} className="qsc-file-action">
                    Rebuild and upload
                  </Button>
                )}
              </div>
              {u.state === 'error' && (
                <IconButton label={`Dismiss ${u.filename}`} onClick={() => patch(u.key, null)}>
                  <X size={16} aria-hidden />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}

      {uploading && <p className="qsx-hint">You can continue once the upload finishes.</p>}

      <ConfirmDialog
        open={!!confirmRemove}
        title={`Remove ${confirmRemove?.filename ?? 'this document'}?`}
        body={`Its ${plural(confirmRemove ? fieldsOn(confirmRemove.id) : 0, 'placed field')} will be removed too.`}
        confirmLabel="Remove document"
        onCancel={() => setConfirmRemove(null)}
        onConfirm={async () => {
          const doc = confirmRemove
          setConfirmRemove(null)
          if (doc) await remove(doc)
        }}
      />
    </div>
  )
}
