import { X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { IconButton } from './community'

export interface DrawerProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  /** Line under the title (time, id). */
  meta?: ReactNode
  children: ReactNode
  footer?: ReactNode
}

/**
 * Right-hand drawer (desktop 480px, bottom sheet below 760px) on the native <dialog>: focus trap, inert page,
 * Esc to close and focus return come from showModal(). DESIGN.md §4.5 Sheet / Drawer.
 */
export function Drawer({ open, ...props }: DrawerProps) {
  return open ? <DrawerInner {...props} /> : null
}

function DrawerInner({ onClose, title, meta, children, footer }: Omit<DrawerProps, 'open'>) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const close = useRef(onClose)
  useLayoutEffect(() => {
    close.current = onClose
  })
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const onCancel = (e: Event) => {
      e.preventDefault()
      close.current()
    }
    // A click on the backdrop lands on the dialog element itself.
    const onClick = (e: MouseEvent) => {
      if (e.target === dialog) close.current()
    }
    dialog.addEventListener('cancel', onCancel)
    dialog.addEventListener('click', onClick)
    return () => {
      dialog.removeEventListener('cancel', onCancel)
      dialog.removeEventListener('click', onClick)
    }
  }, [])
  return (
    <dialog ref={ref} className="qse-drawer" aria-labelledby={titleId}>
      <div className="qse-drawer__panel">
        <header className="qse-drawer__head">
          <div>
            <h2 id={titleId} className="qse-drawer__title">
              {title}
            </h2>
            {meta && <p className="qse-drawer__meta">{meta}</p>}
          </div>
          <IconButton label="Close" onClick={() => close.current()}>
            <X size={16} aria-hidden />
          </IconButton>
        </header>
        <div className="qse-drawer__body">{children}</div>
        {footer && <footer className="qse-drawer__foot">{footer}</footer>}
      </div>
    </dialog>
  )
}
