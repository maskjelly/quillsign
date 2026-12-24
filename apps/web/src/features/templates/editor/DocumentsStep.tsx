import type { DocumentInfo } from '@quillsign/core'
import { useMemo } from 'react'
import { DocumentsManager, type DocumentsAdapter } from '../../composer/documents/DocumentsManager'
import { deleteTemplateDocument, templateDocumentUrl, updateTemplateDocument, uploadTemplateDocument } from '../api'
import { StepHead } from '../../composer/steps/StepHead'
import type { TemplateStore } from './store'

/** Template step 1 — the PDFs the template sends, in order (the composer's documents step on template endpoints). */
export function DocumentsStep({ store, documents }: { store: TemplateStore; documents: DocumentInfo[] }) {
  const templateId = store.draft.templateId
  const adapter = useMemo<DocumentsAdapter>(
    () => ({
      upload: (bytes, filename) => uploadTemplateDocument(templateId, new Blob([bytes as BlobPart], { type: 'application/pdf' }), filename),
      remove: (docId) => deleteTemplateDocument(templateId, docId),
      move: (docId, position) => updateTemplateDocument(templateId, docId, { position }),
      previewUrl: (docId) => templateDocumentUrl(templateId, docId),
    }),
    [templateId],
  )

  return (
    <DocumentsManager
      adapter={adapter}
      documents={documents}
      onUploaded={(doc) => store.applyDocuments([...store.draft.documents, doc])}
      onDocuments={(docs) => store.applyDocuments(docs)}
      flush={() => store.flush()}
      fieldsOn={(docId) => store.draft.fields.filter((f) => f.documentId === docId).length}
      head={
        <StepHead
          index={0}
          total={3}
          title="Add the template’s documents"
          lede="Upload one or more PDFs. Every envelope started from this template sends them together, in this order."
        />
      }
    />
  )
}
