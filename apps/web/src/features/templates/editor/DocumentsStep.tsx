import type { DocumentInfo } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, CircleAlert, FileText, RotateCcw, Trash, X } from 'lucide-react'
import { useState } from 'react'
import { isApiClientError } from '../../../lib/api'
import { openPdf } from '../../../lib/pdf'
import { Button, ConfirmDialog, Dropzone, IconButton, Notice, plural, Spinner } from '../../../ui'
import { checkFile, rebuildLockedPdf, UPLOAD_COPY, UploadError } from '../../composer/upload'
import { deleteTemplateDocument, templateDocumentUrl, updateTemplateDocument, uploadTemplateDocument } from '../api'
import type { TemplateStore } from './store'

interface PendingUpload {
  key: string
  filename: string
  bytes: Uint8Array | null
  state: 'uploading' | 'rebuilding' | 'error'
  error?: UploadError
}

const formatSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** Same error mapping as the composer's uploadPdf, against the template endpoint. */
async function uploadPdf(templateId: string, bytes: Uint8Array, filename: string): Promise<DocumentInfo> {
  try {
    return await uploadTemplateDocument(templateId, new Blob([bytes as BlobPart], { type: 'application/pdf' }), filename)
  } catch (err) {
    if (isApiClientError(err)) {
      if (err.code === 'pdf_encrypted') throw new UploadError('encrypted', UPLOAD_COPY.encrypted)
      if (err.code === 'pdf_invalid') throw new UploadError('invalid', UPLOAD_COPY.invalid)
      if (err.code === 'unsupported_media_type') throw new UploadError('not_pdf', UPLOAD_COPY.not_pdf)
      if (err.code === 'payload_too_large') throw new UploadError('too_large', UPLOAD_COPY.too_large)
      throw new UploadError('other', err.message)
    }
    throw new UploadError('other', 'Couldn’t upload that file. Check your connection and try again.')
  }
}

/** Template step 1 — the PDFs the template sends, in order (composer layout and classes). */
export function DocumentsStep({ store, documents }: { store: TemplateStore; documents: DocumentInfo[] }) {
  const templateId = store.draft.templateId
  const queryClient = useQueryClient()
  const [pending, setPending] = useState<PendingUpload[]>([])
  const [busyDoc, setBusyDoc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<DocumentInfo | null>(null)

  const patch = (key: string, p: Partial<PendingUpload> | null) =>
    setPending((list) => (p ? list.map((u) => (u.key === key ? { ...u, ...p } : u)) : list.filter((u) => u.key !== key)))

  const send = async (key: string, filename: string, bytes: Uint8Array) => {
    try {
      const doc = await uploadPdf(templateId, bytes, filename)
      void openPdf(bytes).then((pdf) => queryClient.setQueryData(['pdf', templateDocumentUrl(templateId, doc.id)], pdf), () => undefined)
      store.applyDocuments([...store.draft.documents, doc])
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

  const run = async (doc: DocumentInfo, op: () => Promise<{ documents: DocumentInfo[] }>, fallback: string) => {
    setBusyDoc(doc.id)
    setError(null)
    try {
      await store.flush().catch(() => undefined)
      store.applyDocuments((await op()).documents)
    } catch (err) {
      setError(isApiClientError(err) ? err.message : fallback)
    } finally {
      setBusyDoc(null)
    }
  }
  const remove = (doc: DocumentInfo) => run(doc, () => deleteTemplateDocument(templateId, doc.id), 'Couldn’t remove that document.')
  const move = (doc: DocumentInfo, delta: number) =>
    run(doc, () => updateTemplateDocument(templateId, doc.id, { position: doc.position + delta }), 'Couldn’t reorder the documents.')

  const fieldsOn = (docId: string) => store.draft.fields.filter((f) => f.documentId === docId).length
  const uploading = pending.some((u) => u.state !== 'error')

  return (
    <div className="qsc-step-page qsc-documents">
      <div className="qsc-step-head">
        <h1>Add the template’s documents</h1>
        <p>Upload one or more PDFs. Every envelope started from this template sends them together, in this order.</p>
      </div>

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
                <FileText size={20} className="qsc-file-icon" aria-hidden />
                <div className="qsc-file-text">
                  <strong title={doc.filename}>{doc.filename}</strong>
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
              {u.state === 'error' ? <CircleAlert size={20} className="qsc-file-icon danger" aria-hidden /> : <Spinner size={20} className="qsc-file-icon" />}
              <div className="qsc-file-text">
                <strong title={u.filename}>{u.filename}</strong>
                {u.state === 'error' ? (
                  <span className="qsc-file-error" role="alert">
                    {u.error?.message}
                  </span>
                ) : (
                  <span>{u.state === 'rebuilding' ? 'Rebuilding from page images…' : 'Uploading…'}</span>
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
