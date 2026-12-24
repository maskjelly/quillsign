import { useEffect, useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react'

interface Props {
  /** Digits only, 0..length characters. */
  value: string
  onChange: (value: string) => void
  /** Called once all boxes are filled (typing, paste or SMS autofill). */
  onComplete?: (value: string) => void
  length?: number
  disabled?: boolean
  invalid?: boolean
  autoFocus?: boolean
  /** Accessible name of the group, e.g. "6-digit code". */
  label: string
  describedBy?: string
}

const digitsOf = (s: string) => s.replace(/\D/g, '')

/**
 * One-time-code entry as separate boxes (DESIGN.md §1.4.9, checkout-grade). Typing advances, Backspace goes back,
 * arrows move, paste and iOS/Android SMS autofill (autocomplete=one-time-code on the first box) spread the digits.
 */
export function CodeInput({ value, onChange, onComplete, length = 6, disabled, invalid, autoFocus, label, describedBy }: Props) {
  const refs = useRef<(HTMLInputElement | null)[]>([])
  // Latest value for focus handlers that run before React re-renders (focus moves inside the change handler).
  const current = useRef(value)
  useLayoutEffect(() => {
    current.current = value
  }, [value])
  const set = (next: string) => {
    current.current = next
    onChange(next)
  }
  const focusAt = (i: number) => {
    const el = refs.current[Math.max(0, Math.min(length - 1, i))]
    el?.focus()
    el?.select()
  }

  useEffect(() => {
    if (autoFocus && !disabled) focusAt(Math.min(value.length, length - 1))
    // Only on mount / when re-enabled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, disabled])

  const commit = (next: string, focusIndex: number) => {
    const clean = digitsOf(next).slice(0, length)
    set(clean)
    if (clean.length === length) {
      refs.current[length - 1]?.blur()
      onComplete?.(clean)
    } else focusAt(focusIndex)
  }

  const onInput = (i: number, raw: string) => {
    const typed = digitsOf(raw)
    if (!typed) return
    // Several digits at once = autofill or paste into a box: fill from this box onwards.
    const before = value.slice(0, i)
    const next = (before + typed + value.slice(i + typed.length)).slice(0, length)
    commit(next, i + typed.length)
  }

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault()
      if (value[i]) set(value.slice(0, i) + value.slice(i + 1))
      else if (i > 0) {
        set(value.slice(0, i - 1) + value.slice(i))
        focusAt(i - 1)
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      focusAt(i - 1)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      focusAt(Math.min(i + 1, value.length))
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = digitsOf(e.clipboardData.getData('text'))
    if (!pasted) return
    e.preventDefault()
    commit(pasted, pasted.length)
  }

  const half = Math.ceil(length / 2)
  const box = (i: number) => (
    <input
      key={i}
      ref={(el) => {
        refs.current[i] = el
      }}
      className="qs-sg-code-box"
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete={i === 0 ? 'one-time-code' : 'off'}
      maxLength={i === 0 ? length : 1}
      aria-label={`Digit ${i + 1} of ${length}`}
      aria-invalid={invalid || undefined}
      disabled={disabled}
      value={value[i] ?? ''}
      // Never let the cursor land past the first empty box.
      onFocus={(e) => (i > current.current.length ? focusAt(current.current.length) : e.currentTarget.select())}
      onChange={(e) => onInput(i, e.target.value.replace(value[i] ?? '', '') || e.target.value)}
      onKeyDown={(e) => onKeyDown(i, e)}
      onPaste={onPaste}
    />
  )
  const indexes = Array.from({ length }, (_, i) => i)
  return (
    <div className={`qs-sg-code${invalid ? ' is-invalid' : ''}`} role="group" aria-label={label} aria-describedby={describedBy}>
      <div className="qs-sg-code-group">{indexes.slice(0, half).map(box)}</div>
      <span className="qs-sg-code-sep" aria-hidden />
      <div className="qs-sg-code-group">{indexes.slice(half).map(box)}</div>
    </div>
  )
}
