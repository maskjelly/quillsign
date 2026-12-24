import { useEffect, useRef, type ComponentProps } from 'react'
import { Search, X } from 'lucide-react'
import { cx } from './cx'
import { Kbd } from './Kbd'

export interface SearchFieldProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'size'> {
  value: string
  onValueChange: (value: string) => void
  /** Accessible label (visually hidden). */
  label?: string
  /** When true, "/" anywhere (outside inputs) focuses the field and a hint is shown. */
  shortcut?: boolean
}

/** Leading search icon, Esc clears, optional "/" to focus (DESIGN.md §4.2). */
export function SearchField({ value, onValueChange, label = 'Search', shortcut, placeholder = 'Search', className, ...rest }: SearchFieldProps) {
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!shortcut) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      e.preventDefault()
      ref.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shortcut])

  return (
    <div className={cx('qs-input', 'qs-input--md', 'has-leading', 'qs-search', className)}>
      <span className="qs-input__icon" aria-hidden>
        <Search size={16} />
      </span>
      <input
        {...rest}
        ref={ref}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            onValueChange('')
          }
          rest.onKeyDown?.(e)
        }}
      />
      {value ? (
        <button type="button" className="qs-input__action" aria-label="Clear search" onClick={() => { onValueChange(''); ref.current?.focus() }}>
          <X size={16} aria-hidden />
        </button>
      ) : (
        shortcut && <span className="qs-search__hint" aria-hidden><Kbd>/</Kbd></span>
      )}
    </div>
  )
}
