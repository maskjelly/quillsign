import { useEffect, useRef } from 'react'

/** True when the event comes from a text-entry element (shortcuts must not steal typing). */
export function isTypingTarget(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
}

/**
 * Single-key shortcut ("/", "n", "?") outside text fields, without Ctrl/Cmd/Alt (DESIGN.md §1.4 keyboard first).
 * Shift is allowed so "?" works.
 */
export function useHotkey(key: string, handler: (e: KeyboardEvent) => void, { enabled = true }: { enabled?: boolean } = {}) {
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if (e.key.toLowerCase() !== key.toLowerCase() || isTypingTarget(e.target)) return
      if (document.querySelector('dialog[open]')) return
      e.preventDefault()
      latest.current(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [key, enabled])
}
