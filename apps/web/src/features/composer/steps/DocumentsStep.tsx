import type { DocumentInfo } from '@quillsign/core'
import { useMemo } from 'react'
import { deleteDocument, documentPreviewUrl, updateDocument } from '../../../lib/api'
import { DocumentsManager, type DocumentsAdapter } from '../documents/DocumentsManager'
import type { ComposerStore } from '../store'
import { uploadPdf } from '../upload'
import { StepHead } from './StepHead'

/** Step 1 — Documents (DESIGN.md §5.6), on the draft envelope's document endpoints. */
export function DocumentsStep({ store, documents }: { store: ComposerStore; documents: DocumentInfo[] }) {
  const envelopeId = store.draft.envelopeId
  const adapter = useMemo<DocumentsAdapter>(
    () => ({
      upload: (bytes, filename) => uploadPdf(envelopeId, bytes, filename),
      remove: (docId) => deleteDocument(envelopeId, docId),
      move: (docId, position) => updateDocument(envelopeId, docId, { position }),
      previewUrl: (docId) => documentPreviewUrl(envelopeId, docId),
    }),
    [envelopeId],
  )

  return (
    <DocumentsManager
      adapter={adapter}
      documents={documents}
      onUploaded={(doc) => store.applyDocuments({ documents: [...store.draft.documents, doc] })}
      onDocuments={(docs) => store.applyDocuments({ documents: docs })}
      flush={() => store.flush()}
      fieldsOn={(docId) => store.draft.fields.filter((f) => f.documentId === docId).length}
      head={<StepHead index={0} title="Add the documents to sign" lede="Upload one or more PDFs. They’re sent together, in this order." />}
    />
  )
}
