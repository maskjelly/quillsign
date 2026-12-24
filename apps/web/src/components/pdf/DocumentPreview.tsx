import type { DocumentInfo, Field } from '@quillsign/core'
import { FilledField } from './FilledField'
import { PdfPage } from './PdfPage'
import { RecipientField } from './RecipientField'
import { useRemotePdf } from './useRemotePdf'
import './fields.css'

export interface PreviewRecipient {
  id: string
  colorIndex: number
  initials: string
  cycled?: boolean
}

interface Props {
  documents: DocumentInfo[]
  fields: Field[]
  recipients: PreviewRecipient[]
  /** Same-origin URL of a document's original bytes (cookie or token auth). */
  fileUrl: (documentId: string) => string
  /** Target page width in CSS px. */
  width: number
  /** Show signed values (signatures, text) instead of the placeholder boxes where present. */
  values?: { signatureImage: (field: Field) => string | undefined }
  /** Only render the first N pages per document (thumbnail strips). */
  maxPagesPerDocument?: number
}

/**
 * Read-only pages of every document with recipient-coloured field overlays (builder review step,
 * envelope detail preview). Pages render lazily; small widths keep the chips and labels compact.
 */
export function DocumentPreview({ documents, fields, recipients, fileUrl, width, values, maxPagesPerDocument }: Props) {
  return (
    <div className="qs-doc-preview">
      {documents.map((doc) => (
        <PreviewDocument
          key={doc.id}
          doc={doc}
          showName={documents.length > 1}
          fields={fields.filter((f) => f.documentId === doc.id)}
          recipients={recipients}
          url={fileUrl(doc.id)}
          width={width}
          values={values}
          maxPages={maxPagesPerDocument}
        />
      ))}
    </div>
  )
}

function PreviewDocument({
  doc,
  showName,
  fields,
  recipients,
  url,
  width,
  values,
  maxPages,
}: {
  doc: DocumentInfo
  showName: boolean
  fields: Field[]
  recipients: PreviewRecipient[]
  url: string
  width: number
  values?: Props['values']
  maxPages?: number
}) {
  const pdf = useRemotePdf(url)
  const pages = maxPages ? doc.pages.slice(0, maxPages) : doc.pages
  const byId = new Map(recipients.map((r) => [r.id, r]))
  const compact = width < 320
  return (
    <section className="qs-doc-preview-doc" aria-label={doc.filename}>
      {showName && <h4 className="qs-doc-preview-name">{doc.filename}</h4>}
      {pdf.isError && <p className="qs-doc-preview-error">Couldn’t load this document preview.</p>}
      {pages.map((size, i) => {
        const scale = width / size.width
        if (!pdf.data) {
          return <div key={i} className="page loading qs-doc-preview-skeleton" style={{ width, height: size.height * scale }} />
        }
        return (
          <PdfPage
            key={i}
            pdf={pdf.data}
            index={i}
            size={size}
            scale={scale}
            eager={i < 2}
            label={`Page ${i + 1} of ${doc.pageCount}`}
          >
            {fields
              .filter((f) => f.page === i)
              .map((f) => {
                const filled = values && (f.value != null || f.signatureId != null)
                if (filled) return <FilledField key={f.id} field={f} scale={scale} imageDataUrl={values.signatureImage(f)} />
                const r = byId.get(f.recipientId)
                return (
                  <RecipientField
                    key={f.id}
                    field={f}
                    scale={scale}
                    colorIndex={r?.colorIndex ?? 0}
                    initials={r?.initials ?? ''}
                    cycled={r?.cycled}
                    compact={compact}
                  />
                )
              })}
          </PdfPage>
        )
      })}
      {maxPages && doc.pageCount > maxPages && (
        <p className="qs-doc-preview-more">
          +{doc.pageCount - maxPages} more page{doc.pageCount - maxPages === 1 ? '' : 's'}
        </p>
      )}
    </section>
  )
}
