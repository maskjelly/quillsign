import { Check } from 'lucide-react'
import { cx } from './cx'

export type StepState = 'upcoming' | 'current' | 'complete' | 'error'

export interface StepItem {
  label: string
  state: StepState
  /** Complete steps are clickable to go back. */
  onClick?: () => void
}

/** Builder stepper (DESIGN.md §4.6). Below 760px: "Step 2 of 4 · Recipients" + thin bar. */
export function Stepper({ steps, label = 'Progress' }: { steps: StepItem[]; label?: string }) {
  const currentIndex = Math.max(0, steps.findIndex((s) => s.state === 'current'))
  const current = steps[currentIndex]
  return (
    <nav aria-label={label} className="qs-stepper">
      <ol className="qs-stepper__list">
        {steps.map((s, i) => {
          const body = (
            <>
              <b className="qs-stepper__num" aria-hidden>
                {s.state === 'complete' ? <Check size={13} strokeWidth={2.4} /> : i + 1}
              </b>
              <span className="qs-stepper__label">{s.label}</span>
              {s.state === 'error' && <span className="qs-stepper__err" aria-label="Needs attention" />}
            </>
          )
          return (
            <li key={s.label} className={cx('qs-stepper__step', `is-${s.state}`)} aria-current={s.state === 'current' ? 'step' : undefined}>
              {s.onClick && s.state !== 'current' ? (
                <button type="button" className="qs-stepper__btn" onClick={s.onClick}>
                  {body}
                </button>
              ) : (
                <span className="qs-stepper__btn">{body}</span>
              )}
            </li>
          )
        })}
      </ol>
      <div className="qs-stepper__compact" aria-hidden>
        <span>
          Step {currentIndex + 1} of {steps.length} · {current?.label}
        </span>
        <span className="qs-stepper__bar">
          <span style={{ width: `${((currentIndex + 1) / Math.max(1, steps.length)) * 100}%` }} />
        </span>
      </div>
    </nav>
  )
}
