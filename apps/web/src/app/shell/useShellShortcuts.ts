import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { ROUTES } from '../routes'

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

const GO: Record<string, string> = { e: ROUTES.dashboard, t: ROUTES.templates, s: ROUTES.settings }

/**
 * App-wide keys (DESIGN.md §1.4 #11): Cmd/Ctrl-K command menu, "/" search, "?" shortcut sheet,
 * "n" new envelope, "g" then e/t/s to jump. Single keys are ignored while typing or while a dialog is open.
 * "/" yields to a page-level search that claims it (kit SearchField `shortcut` calls preventDefault).
 */
export function useShellShortcuts(enabled: boolean, open: { commands: () => void; search: () => void; shortcuts: () => void }) {
  const navigate = useNavigate()
  const handlers = useRef(open)
  handlers.current = open

  useEffect(() => {
    if (!enabled) return
    let pendingG = 0
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        handlers.current.commands()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || isTyping(e.target)) return
      if (document.querySelector('dialog[open]')) return
      const key = e.key
      if (pendingG && Date.now() - pendingG < 1200 && GO[key.toLowerCase()]) {
        pendingG = 0
        e.preventDefault()
        navigate(GO[key.toLowerCase()]!)
        return
      }
      pendingG = 0
      if (key === '/') {
        // Let a page-level search field take "/" first; open the command menu only if nobody did.
        window.setTimeout(() => !e.defaultPrevented && handlers.current.search(), 0)
      } else if (key === '?') {
        e.preventDefault()
        handlers.current.shortcuts()
      } else if (key === 'n' || key === 'N') {
        e.preventDefault()
        navigate(ROUTES.newEnvelope)
      } else if (key === 'g' || key === 'G') {
        pendingG = Date.now()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, navigate])
}
