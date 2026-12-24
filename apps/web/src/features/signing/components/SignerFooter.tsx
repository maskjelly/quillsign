import { ShieldCheck } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'

/**
 * "Secured by Quillsign · Disclosure · Help" (DESIGN.md §5.8). Not brandable; only white label (ee 'white_label',
 * task #166) removes the "Secured by Quillsign" line.
 */
export function SignerFooter({ onDisclosure, onHelp, whiteLabel = false }: { onDisclosure?: () => void; onHelp?: () => void; whiteLabel?: boolean }) {
  const items: { key: string; node: ReactNode }[] = []
  if (!whiteLabel) {
    items.push({
      key: 'secured',
      node: (
        <span className="qs-sg-secured">
          <ShieldCheck size={14} aria-hidden /> Secured by Quillsign
        </span>
      ),
    })
  }
  if (onDisclosure) {
    items.push({
      key: 'disclosure',
      node: (
        <button type="button" className="qs-sg-textlink" onClick={onDisclosure}>
          Disclosure
        </button>
      ),
    })
  }
  if (onHelp) {
    items.push({
      key: 'help',
      node: (
        <button type="button" className="qs-sg-textlink" onClick={onHelp}>
          Help
        </button>
      ),
    })
  }
  if (items.length === 0) return null
  return (
    <footer className="qs-sg-footer">
      {items.map((item, i) => (
        <Fragment key={item.key}>
          {i > 0 && <span aria-hidden>·</span>}
          {item.node}
        </Fragment>
      ))}
    </footer>
  )
}
