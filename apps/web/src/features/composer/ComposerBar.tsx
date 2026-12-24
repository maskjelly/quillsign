import { Check, CloudOff, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { IconButton, Spinner } from '../../ui'
import type { SaveStatus } from './store'

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'Saved',
  pending: 'Saving…',
  saving: 'Saving…',
  retrying: 'Couldn’t save, retrying',
  blocked: 'Not saved yet',
  closed: 'Can’t be edited',
}

/**
 * Slim builder header (DESIGN.md §5.6, §1.4 "focused creation flow"): close · inline title · save state
 * on the left, the step indicator in the middle, optional secondary actions on the right. The primary
 * action lives in the footer (ComposerFooter), bottom-right.
 */
export function ComposerBar({
  title,
  onTitle,
  status,
  problem,
  stepper,
  onBack,
  actions,
  backLabel = 'Envelopes',
  noun = 'envelope',
}: {
  title: string
  onTitle?: (title: string) => void
  status: SaveStatus | null
  problem?: string | null
  stepper: ReactNode
  onBack: () => void
  actions?: ReactNode
  /** Where closing returns to, and the thing being edited (template editor reuses this bar). */
  backLabel?: string
  noun?: string
}) {
  const Noun = `${noun[0]!.toUpperCase()}${noun.slice(1)}`
  return (
    <header className="qsc-bar">
      <div className="qsc-bar-start">
        <IconButton label={`Close and go to ${backLabel}`} tooltipPlacement="bottom" className="qsc-close" onClick={onBack}>
          <X size={18} aria-hidden />
        </IconButton>
        <span className="qsc-bar-rule" aria-hidden />
        <div className="qsc-bar-title">
          <span className="qsc-bar-kicker">{status === null ? `New ${noun}` : `${Noun} draft`}</span>
          {onTitle ? (
            <input
              className="qsc-title-input"
              value={title}
              aria-label={`${Noun} title`}
              placeholder={`Untitled ${noun}`}
              maxLength={200}
              onChange={(e) => onTitle(e.target.value)}
            />
          ) : (
            <span className="qsc-title-static">{title}</span>
          )}
        </div>
        {status && (
          <span className={`qsc-save ${status}`} role="status" title={problem ?? undefined}>
            {status === 'saved' ? (
              <Check size={14} aria-hidden />
            ) : status === 'retrying' || status === 'blocked' ? (
              <CloudOff size={14} aria-hidden />
            ) : status === 'closed' ? null : (
              <Spinner size={12} />
            )}
            <span className="qsc-save-text">{status === 'blocked' && problem ? problem : STATUS_TEXT[status]}</span>
          </span>
        )}
      </div>
      <div className="qsc-bar-steps">{stepper}</div>
      <div className="qsc-bar-actions">{actions}</div>
    </header>
  )
}
