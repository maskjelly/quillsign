import { ChevronLeft, ChevronRight, PenLine } from 'lucide-react'
import { Button, plural } from '../../../ui'
import type { NavPhase } from './useGuidedNav'

interface Props {
  phase: NavPhase
  requiredTotal: number
  requiredDone: number
  /** The field the signer is on: its position among required fields (0 = optional) and name. */
  current: { position: number; name: string } | null
  /** Name of the field "Next" goes to (phones show "Next: Signature"). */
  nextName: string | null
  canPrevious: boolean
  optionalLeft: number
  onPrimary: () => void
  onPrevious: () => void
  onReviewOptional: () => void
}

/**
 * The guided "Next field" control (task #28, DESIGN.md §5.8.3 / 5.8.3m). Desktop: sticky bottom bar with Previous,
 * progress text + segmented meter, and the primary. Phones (< 760px): safe-area aware bottom action bar with
 * "2 of 5" and one big primary. The primary keeps its place as it morphs Start → Next field → Finish signing.
 */
export function SignerNavBar(p: Props) {
  const { phase, requiredTotal: total, requiredDone: done } = p
  let status: string
  if (phase === 'start') status = total ? `${plural(total, 'required field')} to complete` : 'Nothing is required from you'
  else if (phase === 'finish') status = 'All required fields are done'
  else if (p.current && p.current.position) status = `Field ${p.current.position} of ${total} required · ${p.current.name}`
  else if (p.current) status = `Optional · ${p.current.name}`
  else status = `${done} of ${total} required fields done`

  const desktop = phase === 'start' ? 'Start' : phase === 'finish' ? 'Finish signing' : 'Next field'
  const mobile = phase === 'next' && p.nextName ? `Next: ${p.nextName}` : desktop

  return (
    <nav className="qs-sg-nav" aria-label="Signing progress">
      <div className="qs-sg-nav-inner">
        <Button variant="subtle" className="qs-sg-nav-prev" onClick={p.onPrevious} disabled={!p.canPrevious}
          leadingIcon={<ChevronLeft size={16} aria-hidden />}>
          Previous
        </Button>

        <div className="qs-sg-nav-progress">
          <p className="qs-sg-nav-status">
            <span className="qs-sg-nav-status-desktop">{status}</span>
            <span className="qs-sg-nav-status-mobile" aria-hidden>
              <strong>{done}</strong> of {total}
            </span>
            {phase === 'finish' && p.optionalLeft > 0 && (
              <button type="button" className="qs-sg-textlink qs-sg-nav-optional" onClick={p.onReviewOptional}>
                Review {plural(p.optionalLeft, 'optional field')}
              </button>
            )}
          </p>
          <div className="qs-sg-meter" role="progressbar" aria-label="Required fields completed" aria-valuemin={0} aria-valuemax={total}
            aria-valuenow={done} aria-valuetext={`${done} of ${total} required fields completed`}>
            {total <= 12 ? (
              Array.from({ length: total }, (_, i) => <span key={i} className={i < done ? 'on' : ''} />)
            ) : (
              <span className="on" style={{ flex: 'none', width: `${(done / total) * 100}%` }} />
            )}
          </div>
        </div>

        <Button variant="primary" size="lg" className="qs-sg-nav-primary" onClick={p.onPrimary}
          leadingIcon={phase === 'finish' ? <PenLine size={18} aria-hidden /> : undefined}
          trailingIcon={phase !== 'finish' ? <ChevronRight size={18} aria-hidden /> : undefined}>
          <span className="qs-sg-nav-label-desktop">{desktop}</span>
          <span className="qs-sg-nav-label-mobile">{mobile}</span>
        </Button>
      </div>
    </nav>
  )
}
