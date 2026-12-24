import type { DocumentInfo, SignerField } from '@quillsign/core'
import { useMemo } from 'react'
import { isComplete, isRequiredStep, isStep, isTouched, readingOrder, type SigningDraft } from '../model'

export type NavPhase = 'start' | 'next' | 'finish'

/**
 * Guided navigation state (task #28, DESIGN.md §5.8.3): own steps in reading order, required progress, and where
 * "Next field" goes: the next incomplete required field after the current one, wrapping around.
 */
export function useGuidedNav(fields: SignerField[], documents: DocumentInfo[], draft: SigningDraft, currentId: string | null, started: boolean) {
  const ordered = useMemo(() => readingOrder(fields, documents), [fields, documents])
  const steps = useMemo(() => ordered.filter(isStep), [ordered])
  const required = useMemo(() => steps.filter(isRequiredStep), [steps])

  return useMemo(() => {
    const incomplete = required.filter((f) => !isComplete(f, draft))
    const done = required.length - incomplete.length
    const current = steps.find((f) => f.id === currentId) ?? null
    const idx = current ? steps.indexOf(current) : -1

    const nextIncomplete = (): SignerField | null => {
      if (!incomplete.length) return null
      for (let i = 1; i <= steps.length; i++) {
        const f = steps[(idx + i + steps.length) % steps.length]!
        if (isRequiredStep(f) && !isComplete(f, draft) && f.id !== currentId) return f
      }
      return incomplete[0] ?? null
    }
    const previous = idx > 0 ? steps[idx - 1]! : null
    const optionalLeft = steps.filter((f) => !isRequiredStep(f) && !isTouched(f, draft))
    const phase: NavPhase = !started ? 'start' : incomplete.length ? 'next' : 'finish'
    const positionOf = (f: SignerField) => required.indexOf(f) + 1 // 0 = optional

    return { ordered, steps, required, incomplete, done, current, nextIncomplete, previous, optionalLeft, phase, positionOf }
  }, [ordered, steps, required, draft, currentId, started])
}
