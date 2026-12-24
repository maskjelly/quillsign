import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '../../ui'

/**
 * Sticky action bar at the bottom of the builder (§1.4 "one primary action bottom-right"): Back on the
 * left, a one-line context hint and the single primary action on the right.
 */
export function ComposerFooter({ onBack, backLabel, hint, primary }: { onBack?: () => void; backLabel?: string; hint?: ReactNode; primary: ReactNode }) {
  return (
    <footer className="qsc-foot">
      <div className="qsc-foot-start">
        {onBack && (
          <Button variant="secondary" leadingIcon={<ArrowLeft size={16} aria-hidden />} onClick={onBack}>
            {backLabel ?? 'Back'}
          </Button>
        )}
      </div>
      <div className="qsc-foot-end">
        {hint && <span className="qsc-foot-hint">{hint}</span>}
        {primary}
      </div>
    </footer>
  )
}
