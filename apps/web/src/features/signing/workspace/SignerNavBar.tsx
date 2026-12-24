import { ChevronLeft, ChevronRight, PenLine } from 'lucide-react'
import type { Ref } from 'react'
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
  /** The primary button, so the workspace can hand focus to "Finish signing" after the last field. */
  primaryRef?: Ref<HTMLButtonElement>
}

/**
 * The guided "Next field" bar (DESIGN.md §5.8.3 / 5.8.3m, v2): a white bar pinned to the bottom with a top hairline.
 * Left: "2 of 5 fields" + a 4px progress bar. Middle (desktop): where the signer is. Right: Previous (quiet) and the
 * one primary, which keeps its place as it morphs Start → Next field → Finish signing. Phones: count + bar on the
 * left, the primary (44px) filling the rest; Previous moves to the ⋯ menu.
 */
export function SignerNavBar(p: Props) {
  const { phase, requiredTotal: total, requiredDone: done } = p
  let status: string
  if (phase === 'start') status = total ? "We'll take you to each field in turn" : 'Nothing is required from you'
  else if (phase === 'finish') status = 'All required fields are done'
  else if (p.current && p.current.position) status = `${p.current.name} · field ${p.current.position} of ${total}`
  else if (p.current) status = `${p.current.name} · optional`
  else status = `${plural(total - done, 'required field')} left`

  const desktop = phase === 'start' ? 'Start' : phase === 'finish' ? 'Finish signing' : 'Next field'
  const mobile = phase === 'next' && p.nextName ? `Next: ${p.nextName}` : desktop
  const pct = total ? Math.round((done / total) * 100) : 100

  return (
    <nav className="qs-sg-nav" aria-label="Signing progress">
      <div className="qs-sg-nav-inner">
        <div className="qs-sg-nav-progress">
          <p className="qs-sg-nav-count">
            <strong>{done}</strong> of {total}
            <span className="qs-sg-nav-count-unit"> {total === 1 ? 'field' : 'fields'}</span>
          </p>
          <div className="qs-sg-meter" role="progressbar" aria-label="Required fields completed" aria-valuemin={0} aria-valuemax={total}
            aria-valuenow={done} aria-valuetext={`${done} of ${total} required fields completed`}>
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>

        <p className="qs-sg-nav-status">
          <span className="qs-sg-nav-status-text">{status}</span>
          {phase === 'finish' && p.optionalLeft > 0 && (
            <button type="button" className="qs-sg-textlink qs-sg-nav-optional" onClick={p.onReviewOptional}>
              Review {plural(p.optionalLeft, 'optional field')}
            </button>
          )}
        </p>

        <Button variant="subtle" className="qs-sg-nav-prev" onClick={p.onPrevious} disabled={!p.canPrevious}
          leadingIcon={<ChevronLeft size={16} aria-hidden />}>
          Previous
        </Button>

        <Button ref={p.primaryRef} variant="primary" size="lg" className="qs-sg-nav-primary" onClick={p.onPrimary}
          leadingIcon={phase === 'finish' ? <PenLine size={18} aria-hidden /> : undefined}
          trailingIcon={phase !== 'finish' ? <ChevronRight size={18} aria-hidden /> : undefined}>
          <span className="qs-sg-nav-label-desktop">{desktop}</span>
          <span className="qs-sg-nav-label-mobile">{mobile}</span>
        </Button>
      </div>
    </nav>
  )
}
