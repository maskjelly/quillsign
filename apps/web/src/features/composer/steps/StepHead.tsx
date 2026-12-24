import type { ReactNode } from 'react'
import { STEPS } from '../validation'

/** Step heading: "Step 2 of 4" eyebrow, title (display-s) and one muted sentence. */
export function StepHead({ index, total = STEPS.length, title, lede, aside }: { index: number; total?: number; title: string; lede: ReactNode; aside?: ReactNode }) {
  return (
    <div className="qsc-step-head">
      <div>
        <p className="qsc-eyebrow">
          Step {index + 1} of {total}
        </p>
        <h1>{title}</h1>
        <p className="qsc-lede">{lede}</p>
      </div>
      {aside}
    </div>
  )
}
