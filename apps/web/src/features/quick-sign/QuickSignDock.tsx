import { Keyboard, Maximize2, Minus, Plus } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { IconButton, Kbd } from '../../ui'

export const MIN_ZOOM = 0.3
export const MAX_ZOOM = 3

interface Props {
  scale: number
  fieldCount: number
  signatureCount: number
  showKeys: boolean
  onZoom: (delta: number) => void
  onFit: () => void
  onToggleKeys: (open: boolean) => void
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['1', '–', '5'], label: 'Pick a field' },
  { keys: ['Esc'], label: 'Cancel placing, deselect' },
  { keys: ['←', '→', '↑', '↓'], label: 'Nudge the selected field (Shift for more)' },
  { keys: ['Del'], label: 'Remove the selected field' },
  { keys: ['+', '−'], label: 'Zoom in, zoom out' },
  { keys: ['0'], label: 'Fit width' },
  { keys: [IS_MAC ? '⌘' : 'Ctrl', 'S'], label: 'Download signed PDF' },
]

/**
 * Floating toolbar at the bottom of the document well (DESIGN.md §4.7 zoom pill): zoom, fit width,
 * the placed-field count and the keyboard shortcut sheet.
 */
export function QuickSignDock({ scale, fieldCount, signatureCount, showKeys, onZoom, onFit, onToggleKeys }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!showKeys) return
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onToggleKeys(false)
    window.addEventListener('pointerdown', away)
    return () => window.removeEventListener('pointerdown', away)
  }, [showKeys, onToggleKeys])

  return (
    <div className="qs-quick-dock" ref={ref}>
      {showKeys && (
        <div className="qs-quick-keys" id="qs-quick-keys" role="dialog" aria-label="Keyboard shortcuts">
          <p className="qs-quick-overline">Keyboard shortcuts</p>
          <dl>
            {SHORTCUTS.map((s) => (
              <div key={s.label}>
                <dt>{s.label}</dt>
                <dd>
                  {s.keys.map((k) => (k === '–' ? <span key={k}>–</span> : <Kbd key={k}>{k}</Kbd>))}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <div className="qs-quick-zoom" role="group" aria-label="Zoom">
        <IconButton label="Zoom out" disabled={scale <= MIN_ZOOM} onClick={() => onZoom(-0.2)}>
          <Minus size={16} strokeWidth={1.75} />
        </IconButton>
        <span className="qs-quick-zoom__value" aria-live="polite">
          {Math.round(scale * 100)}%
        </span>
        <IconButton label="Zoom in" disabled={scale >= MAX_ZOOM} onClick={() => onZoom(0.2)}>
          <Plus size={16} strokeWidth={1.75} />
        </IconButton>
        <IconButton label="Fit width" onClick={onFit}>
          <Maximize2 size={15} strokeWidth={1.75} />
        </IconButton>
      </div>
      {fieldCount > 0 && (
        <div className="qs-quick-count" role="status">
          <span className={signatureCount ? 'qs-quick-count__dot is-ready' : 'qs-quick-count__dot'} aria-hidden />
          {fieldCount} field{fieldCount === 1 ? '' : 's'} placed
          {signatureCount === 0 && <span className="qs-quick-count__muted"> · no signature yet</span>}
        </div>
      )}
      <div className="qs-quick-dock__end">
        <IconButton
          label="Keyboard shortcuts"
          aria-expanded={showKeys}
          aria-controls={showKeys ? 'qs-quick-keys' : undefined}
          aria-keyshortcuts="?"
          onClick={() => onToggleKeys(!showKeys)}
          className={showKeys ? 'is-active' : undefined}
        >
          <Keyboard size={16} strokeWidth={1.75} />
        </IconButton>
      </div>
    </div>
  )
}
