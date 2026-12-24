import type { EnvelopeSummary } from '@quillsign/core'
import { Ban, Download, Eye, FileBadge, Mail, Pencil, Trash2, UserPen } from 'lucide-react'
import { editEnvelopePath, envelopePath } from '../../app/routes'
import { certificatePdfUrl, completedPdfUrl } from '../../lib/api'
import { Menu, type MenuItem } from '../../ui'

export type RowAction = 'delete' | 'void'

/** Row menu by status (DESIGN.md §5.5). Remind / correct open the envelope detail where the recipient is chosen. */
export function EnvelopeRowMenu({ envelope, onAction }: { envelope: EnvelopeSummary; onAction: (a: RowAction, e: EnvelopeSummary) => void }) {
  const view: MenuItem = { label: 'View', icon: <Eye />, to: envelopePath(envelope.id) }
  let items: MenuItem[]
  switch (envelope.status) {
    case 'draft':
      items = [
        { label: 'Edit', icon: <Pencil />, to: editEnvelopePath(envelope.id) },
        { label: 'Delete…', icon: <Trash2 />, tone: 'danger', onSelect: () => onAction('delete', envelope) },
      ]
      break
    case 'sent':
      items = [
        view,
        { label: 'Remind…', icon: <Mail />, to: `${envelopePath(envelope.id)}?action=remind` },
        { label: 'Correct recipient…', icon: <UserPen />, to: `${envelopePath(envelope.id)}?action=correct` },
        { label: 'Void…', icon: <Ban />, tone: 'danger', onSelect: () => onAction('void', envelope) },
      ]
      break
    case 'completed':
      items = [
        view,
        { label: 'Download signed PDF', icon: <Download />, href: completedPdfUrl(envelope.id), download: true },
        { label: 'Download certificate', icon: <FileBadge />, href: certificatePdfUrl(envelope.id), download: true },
      ]
      break
    default:
      items = [view]
  }
  return <Menu label={`Actions for ${envelope.title}`} items={items} />
}
