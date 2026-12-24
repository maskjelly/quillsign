import { ShieldCheck } from 'lucide-react'

/** "Secured by Quillsign · Disclosure · Help" (DESIGN.md §5.8). Not brandable. */
export function SignerFooter({ onDisclosure, onHelp }: { onDisclosure?: () => void; onHelp?: () => void }) {
  return (
    <footer className="qs-sg-footer">
      <span className="qs-sg-secured">
        <ShieldCheck size={14} aria-hidden /> Secured by Quillsign
      </span>
      {onDisclosure && (
        <>
          <span aria-hidden>·</span>
          <button type="button" className="qs-sg-textlink" onClick={onDisclosure}>
            Disclosure
          </button>
        </>
      )}
      {onHelp && (
        <>
          <span aria-hidden>·</span>
          <button type="button" className="qs-sg-textlink" onClick={onHelp}>
            Help
          </button>
        </>
      )}
    </footer>
  )
}
