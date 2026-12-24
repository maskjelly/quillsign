import { ArrowLeft, Check, CloudOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, Spinner } from '../../ui'
import type { SaveStatus } from './store'

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'Saved',
  pending: 'Saving…',
  saving: 'Saving…',
  retrying: 'Couldn’t save, retrying',
  blocked: 'Not saved yet',
  closed: 'Can’t be edited',
}

/** Builder top bar (DESIGN.md §5.6): ← Envelopes · inline title · save status · stepper · actions. */
export function ComposerBar({
  title,
  onTitle,
  status,
  problem,
  stepper,
  onBack,
  actions,
}: {
  title: string
  onTitle?: (title: string) => void
  status: SaveStatus | null
  problem?: string | null
  stepper: ReactNode
  onBack: () => void
  actions: ReactNode
}) {
  return (
    <header className="qsc-bar">
      <div className="qsc-bar-start">
        <Button variant="subtle" size="sm" className="qsc-back" leadingIcon={<ArrowLeft size={16} aria-hidden />} onClick={onBack}>
          <span className="qsc-back-label">Envelopes</span>
        </Button>
        {onTitle ? (
          <input
            className="qsc-title-input"
            value={title}
            aria-label="Envelope title"
            placeholder="Untitled envelope"
            maxLength={200}
            onChange={(e) => onTitle(e.target.value)}
          />
        ) : (
          <span className="qsc-title-static">{title}</span>
        )}
        {status && (
          <span className={`qsc-save ${status}`} role="status" title={problem ?? undefined}>
            {status === 'saved' ? (
              <Check size={14} aria-hidden />
            ) : status === 'retrying' || status === 'blocked' ? (
              <CloudOff size={14} aria-hidden />
            ) : status === 'closed' ? null : (
              <Spinner size={12} />
            )}
            {status === 'blocked' && problem ? problem : STATUS_TEXT[status]}
          </span>
        )}
      </div>
      <div className="qsc-bar-steps">{stepper}</div>
      <div className="qsc-bar-actions">{actions}</div>
    </header>
  )
}
