import { useId, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { FileText } from 'lucide-react'
import { cx } from './cx'
import { Notice } from './Notice'

export interface DropzoneProps {
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  variant?: 'hero' | 'panel' | 'compact'
  title?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  disabled?: boolean
  icon?: ReactNode
  className?: string
}

/** MVP .dropzone as a component (DESIGN.md §4.2). Errors render as an inline Notice beneath. */
export function Dropzone({
  onFiles, accept = 'application/pdf,.pdf', multiple = false, variant = 'panel', title = 'Drop a PDF here',
  hint = 'or click to choose a file', error, disabled, icon, className,
}: DropzoneProps) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const id = useId()

  const take = (list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (files.length) onFiles(multiple ? files : files.slice(0, 1))
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (!disabled) take(e.dataTransfer.files)
  }

  return (
    <div className={cx('qs-dropzone-wrap', className)}>
      <button
        type="button"
        className={cx('qs-dropzone', `qs-dropzone--${variant}`, over && 'is-over')}
        disabled={disabled}
        aria-describedby={error ? `${id}-err` : undefined}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <span className="qs-dropzone__icon" aria-hidden>
          {icon ?? <FileText size={variant === 'compact' ? 20 : 28} />}
        </span>
        <span className="qs-dropzone__text">
          <strong>{title}</strong>
          {hint && <span>{hint}</span>}
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          take(e.target.files)
          e.target.value = ''
        }}
      />
      {error && (
        <div id={`${id}-err`}>
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </div>
  )
}
