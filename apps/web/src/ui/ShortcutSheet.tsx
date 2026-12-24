import { Fragment } from 'react'
import { Kbd } from './Kbd'
import { Modal } from './Modal'

export interface Shortcut {
  /** Keys pressed together or in sequence, e.g. ['/'] or ['g', 'e']. */
  keys: string[]
  label: string
}

export interface ShortcutGroup {
  title: string
  shortcuts: Shortcut[]
}

export interface ShortcutSheetProps {
  open: boolean
  onClose: () => void
  groups: ShortcutGroup[]
  title?: string
}

/** "?" keyboard shortcut sheet (DESIGN.md §1.4 keyboard first). Pair with useHotkey('?', …). */
export function ShortcutSheet({ open, onClose, groups, title = 'Keyboard shortcuts' }: ShortcutSheetProps) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm" className="qs-shortcuts">
      <div className="qs-shortcuts__groups">
        {groups.map((g) => (
          <section key={g.title} className="qs-shortcuts__group">
            <h3 className="qs-shortcuts__title">{g.title}</h3>
            <dl className="qs-shortcuts__list">
              {g.shortcuts.map((s) => (
                <div key={s.label} className="qs-shortcuts__row">
                  <dt>{s.label}</dt>
                  <dd>
                    {s.keys.map((k, i) => (
                      <Fragment key={`${k}-${i}`}>
                        {i > 0 && <span className="qs-shortcuts__then">then</span>}
                        <Kbd>{k}</Kbd>
                      </Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  )
}
