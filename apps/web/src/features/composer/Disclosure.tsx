import { ChevronRight } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { cx } from '../../ui'

/**
 * Progressive disclosure (§1.4 principle 5): a quiet toggle row that reveals advanced options.
 * `summary` shows what is set while collapsed ("Reminders on · Access code").
 */
export function Disclosure({
  label,
  summary,
  defaultOpen = false,
  className,
  children,
}: {
  label: ReactNode
  summary?: ReactNode
  defaultOpen?: boolean
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <div className={cx('qsc-disclosure', open && 'is-open', className)}>
      <button type="button" className="qsc-disclosure-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <ChevronRight size={16} className="qsc-disclosure-chevron" aria-hidden />
        <span className="qsc-disclosure-label">{label}</span>
        {summary && !open && <span className="qsc-disclosure-summary">{summary}</span>}
      </button>
      <div id={id} className="qsc-disclosure-body" hidden={!open}>
        {children}
      </div>
    </div>
  )
}
