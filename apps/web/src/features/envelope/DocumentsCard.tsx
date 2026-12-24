import type { DocumentInfo, Envelope } from '@quillsign/core'
import { Download, FileX2, Layers } from 'lucide-react'
import { useState } from 'react'
import { DocumentPreview } from '../../components/pdf/DocumentPreview'
import { PdfPage } from '../../components/pdf/PdfPage'
import { recipientInitials } from '../../components/pdf/recipients'
import { useRemotePdf } from '../../components/pdf/useRemotePdf'
import { documentFileUrl, documentPreviewUrl } from '../../lib/api'
import { Button, Card, formatDate, plural } from '../../ui'

const THUMB_W = 44

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** First page as a small white thumbnail (preview route: never audited). */
function Thumb({ envelopeId, doc }: { envelopeId: string; doc: DocumentInfo }) {
  const pdf = useRemotePdf(documentPreviewUrl(envelopeId, doc.id))
  const size = doc.pages[0]
  if (!size) return <span className="qsd-thumb is-empty" aria-hidden />
  const scale = THUMB_W / size.width
  return (
    <span className="qsd-thumb" aria-hidden style={{ height: size.height * scale }}>
      {pdf.data && <PdfPage pdf={pdf.data} index={0} size={size} scale={scale} eager />}
    </span>
  )
}

/**
 * Documents in the envelope (DESIGN.md §1.4.6 main column): one row per file with a first-page thumbnail,
 * pages, size and a download, plus "View pages" with the field overlays. After a retention purge the
 * files are gone: rows say so and nothing tries to load them (the server would answer 410).
 */
export function DocumentsCard({
  envelope: env,
  purgedAt,
  onDownload,
}: {
  envelope: Envelope
  /** Set when retention removed the files; undefined while that isn't known yet (nothing is loaded then). */
  purgedAt: string | null | undefined
  onDownload: (url: string, filename: string) => void
}) {
  const purged = purgedAt != null
  const known = purgedAt !== undefined
  const [showPages, setShowPages] = useState(env.status === 'draft')
  const previewRecipients = env.recipients.map((r) => ({ id: r.id, colorIndex: r.colorIndex, initials: recipientInitials(r.name, r.email) }))
  const signatureImage = (f: { signatureId: string | null }) => env.signatures.find((s) => s.id === f.signatureId)?.imageDataUrl
  const totalPages = env.documents.reduce((n, d) => n + d.pageCount, 0)

  return (
    <Card
      title={env.documents.length > 1 ? 'Documents' : 'Document'}
      description={env.documents.length ? `${plural(env.documents.length, 'file')} · ${plural(totalPages, 'page')}` : undefined}
      className="qsd-docs-card"
      actions={
        known && !purged && env.documents.length > 0 ? (
          <Button size="sm" variant="secondary" leadingIcon={<Layers size={14} aria-hidden />} aria-expanded={showPages} onClick={() => setShowPages((v) => !v)}>
            {showPages ? 'Hide pages' : 'View pages'}
          </Button>
        ) : undefined
      }
    >
      {env.documents.length === 0 && <p className="qsx-hint">No documents yet.</p>}
      <ul className="qsd-docs">
        {env.documents.map((d) => (
          <li key={d.id} className="qsd-doc">
            {purged ? (
              <span className="qsd-thumb is-purged" aria-hidden>
                <FileX2 size={18} />
              </span>
            ) : known ? (
              <Thumb envelopeId={env.id} doc={d} />
            ) : (
              <span className="qsd-thumb is-empty" aria-hidden />
            )}
            <div className="qsd-doc-text">
              <strong title={d.filename}>{d.filename}</strong>
              <span>{purged ? `Removed ${formatDate(purgedAt)} · ${plural(d.pageCount, 'page')}` : `${plural(d.pageCount, 'page')} · ${fileSize(d.sizeBytes)}`}</span>
            </div>
            {!purged && (
              <Button
                size="sm"
                variant="subtle"
                leadingIcon={<Download size={14} aria-hidden />}
                aria-label={`Download original ${d.filename}`}
                onClick={() => onDownload(documentFileUrl(env.id, d.id), d.filename)}
              >
                Original
              </Button>
            )}
          </li>
        ))}
      </ul>
      {showPages && known && !purged && env.documents.length > 0 && (
        <div className="qsd-pages">
          <DocumentPreview
            documents={env.documents}
            fields={env.fields}
            recipients={previewRecipients}
            fileUrl={(docId) => documentPreviewUrl(env.id, docId)}
            width={340}
            maxPagesPerDocument={4}
            values={{ signatureImage }}
          />
        </div>
      )}
    </Card>
  )
}
