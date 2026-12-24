import { useCallback, useEffect, useState } from 'react'

/** Copy text to the clipboard; `copied` stays true for ~1.6s for "Copied" feedback. */
export function useClipboard(resetMs = 1600): { copied: boolean; copy: (text: string) => Promise<boolean> } {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = window.setTimeout(() => setCopied(false), resetMs)
    return () => window.clearTimeout(t)
  }, [copied, resetMs])
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      return true
    } catch {
      return false
    }
  }, [])
  return { copied, copy }
}
