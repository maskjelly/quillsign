import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cx } from './cx'
import { IconButton } from './IconButton'

export interface ModalProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  /** sm 480 (confirm) · md 640 (adopt signature) · lg 800 (preview). */
  size?: 'sm' | 'md' | 'lg'
  children?: ReactNode
  footer?: ReactNode
  /** While true, Esc / backdrop / close button do nothing. */
  busy?: boolean
  className?: string
}

/**
 * DESIGN.md §4.5 Modal on the native <dialog> element: showModal() gives the focus trap, inert page
 * and focus return for free. Esc closes unless busy. Below 760px it renders as a full-height sheet.
 */
export function Modal({ open, ...props }: ModalProps) {
  return open ? <ModalInner {...props} /> : null
}

function ModalInner({ onClose, title, description, size = 'sm', children, footer, busy, className }: Omit<ModalProps, 'open'>) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descId = useId()
  const latest = useRef({ onClose, busy })
  useLayoutEffect(() => {
    latest.current = { onClose, busy }
  })

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    // showModal() focuses the first focusable element, which is the close button: start on the dialog
    // itself instead (no stray focus ring; Tab still enters the content) unless a child took focus.
    if (document.activeElement?.closest('.qs-modal__close')) dialog.focus()
    const root = document.documentElement
    const prev = root.style.overflow
    root.style.overflow = 'hidden'
    return () => {
      root.style.overflow = prev
      if (dialog.open) dialog.close()
    }
  }, [])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const onCancel = (e: Event) => {
      e.preventDefault()
      if (!latest.current.busy) latest.current.onClose()
    }
    dialog.addEventListener('cancel', onCancel)
    return () => dialog.removeEventListener('cancel', onCancel)
  }, [])

  return (
    <dialog
      ref={ref}
      className={cx('qs-modal', `qs-modal--${size}`, className)}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onMouseDown={(e) => {
        // Backdrop click: the dialog element itself is the target only outside the panel.
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="qs-modal__panel">
        <header className="qs-modal__head">
          <div className="qs-modal__heading">
            <h2 id={titleId} className="qs-modal__title">
              {title}
            </h2>
            {description && (
              <p id={descId} className="qs-modal__desc">
                {description}
              </p>
            )}
          </div>
          <IconButton label="Close" size="sm" className="qs-modal__close" onClick={onClose} disabled={busy} tooltip={false}>
            <X size={16} aria-hidden />
          </IconButton>
        </header>
        <div className="qs-modal__body">{children}</div>
        {footer && <footer className="qs-modal__foot">{footer}</footer>}
      </div>
    </dialog>
  )
}
