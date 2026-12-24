import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { cx } from './cx'

export interface ToastOptions {
  message: ReactNode
  tone?: 'info' | 'success' | 'error'
  action?: { label: string; onClick: () => void }
  /** ms; default 5000. Errors never auto-dismiss. */
  duration?: number
}

interface ToastItem extends ToastOptions {
  id: number
}

interface ToastApi {
  toast: (options: ToastOptions) => number
  dismiss: (id: number) => void
}

const ToastContext = createContext<ToastApi | null>(null)
const MAX = 3
const ICONS = { info: Info, success: CircleCheck, error: CircleAlert }

/** Transient confirmations (DESIGN.md §4.4): bottom-right desktop, bottom-centre mobile, max 3. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const seq = useRef(0)
  const timers = useRef(new Map<number, number>())

  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setItems((list) => list.filter((t) => t.id !== id))
  }, [])

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = ++seq.current
      setItems((list) => [...list, { ...options, id }].slice(-MAX))
      if (options.tone !== 'error') timers.current.set(id, window.setTimeout(() => dismiss(id), options.duration ?? 5000))
      return id
    },
    [dismiss],
  )

  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="qs-toasts" role="status" aria-live="polite">
        {items.map((t) => {
          const Icon = ICONS[t.tone ?? 'info']
          return (
            <div key={t.id} className={cx('qs-toast', `qs-toast--${t.tone ?? 'info'}`)}>
              <Icon size={18} aria-hidden className="qs-toast__icon" />
              <span className="qs-toast__msg">{t.message}</span>
              {t.action && (
                <button
                  type="button"
                  className="qs-toast__action"
                  onClick={() => {
                    t.action!.onClick()
                    dismiss(t.id)
                  }}
                >
                  {t.action.label}
                </button>
              )}
              <button type="button" className="qs-toast__close" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                <X size={16} aria-hidden />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider> (mounted by AppProviders)')
  return ctx
}
