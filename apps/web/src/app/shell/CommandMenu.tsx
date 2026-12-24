import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CornerDownLeft, FileText, Keyboard, ListFilter, Plus, Search, Settings } from 'lucide-react'
import { useNavigate } from 'react-router'
import { envelopeListKey } from '../../features/dashboard/queries'
import { FILTERS } from '../../features/dashboard/filters'
import { SECTIONS as COMMUNITY_SECTIONS, type SectionMeta } from '../../features/settings/sections'
import { listEnvelopes } from '../../lib/api'
import { cx, Kbd, StatusBadge } from '../../ui'
import { envelopePath, ROUTES, settingsPath } from '../routes'
import { NavLock } from './AppNav'
import type { AppNavGroup } from './useAppNav'

interface Command {
  id: string
  group: 'Envelopes' | 'Actions' | 'Go to' | 'Settings'
  label: string
  /** Extra words that match the query. */
  keywords?: string
  icon: ReactNode
  hint?: ReactNode
  run: () => void
}

type SectionEntry = Pick<SectionMeta, 'id' | 'label' | 'description'>

/**
 * Settings sections for the menu. Starts from the community metadata (no section components, so the shell
 * bundle stays small), then, once the menu is open, loads the settings registry in the background to add the
 * commercial sections (ee/web). That import is the same chunk the /settings route loads anyway.
 */
function useSettingsSections(): readonly SectionEntry[] {
  const [sections, setSections] = useState<readonly SectionEntry[]>(COMMUNITY_SECTIONS)
  useEffect(() => {
    let alive = true
    import('../../features/settings/registry').then(
      (m) => alive && setSections(m.SETTINGS_SECTIONS),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [])
  return sections
}

const dashboardSearch = (q: string) => `${ROUTES.dashboard}?status=all&q=${encodeURIComponent(q)}`

/**
 * Cmd/Ctrl-K command menu (DESIGN.md §1.4 #11): jump to any page or settings section, start an envelope,
 * and search envelopes by title or recipient (top 5 results inline, Enter on the query opens the filtered
 * list). Combobox + listbox pattern on a native <dialog> (focus trap, Esc closes).
 */
export function CommandMenu({ nav, onClose, onShowShortcuts }: { nav: AppNavGroup[]; onClose: () => void; onShowShortcuts: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const listId = useId()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [active, setActive] = useState(0)
  const sections = useSettingsSections()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    const onCancel = (e: Event) => {
      e.preventDefault()
      onClose()
    }
    dialog.addEventListener('cancel', onCancel)
    return () => dialog.removeEventListener('cancel', onCancel)
  }, [onClose])

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 180)
    return () => window.clearTimeout(t)
  }, [query])

  const search = { view: 'all' as const, q: debounced, limit: 5 }
  const results = useQuery({
    queryKey: envelopeListKey(search),
    queryFn: () => listEnvelopes(search),
    enabled: debounced.length >= 2,
    staleTime: 15_000,
  })

  const go = (to: string) => () => {
    onClose()
    navigate(to)
  }

  const commands = ((): Command[] => {
    const pages: Command[] = nav
      .flatMap((g) => g.entries)
      .map((e) => ({
        id: `nav:${e.to}`,
        group: 'Go to',
        label: e.label,
        keywords: e.plan ? `${e.plan} locked upgrade` : undefined,
        icon: e.icon,
        hint: e.plan ? <NavLock plan={e.plan} native className="qs-cmdk__lock" /> : undefined,
        run: go(e.to),
      }))
    const views: Command[] = FILTERS.filter((f) => f.value !== 'all').map((f) => ({
      id: `view:${f.value}`,
      group: 'Go to',
      label: `Envelopes: ${f.label}`,
      keywords: 'filter status',
      icon: <ListFilter />,
      run: go(`${ROUTES.dashboard}?status=${f.value}`),
    }))
    const settings: Command[] = sections.map((s) => ({
      id: `settings:${s.id}`,
      group: 'Settings',
      label: s.label,
      keywords: s.description,
      icon: <Settings />,
      run: go(settingsPath(s.id)),
    }))
    const actions: Command[] = [
      { id: 'new', group: 'Actions', label: 'New envelope', keywords: 'send create', icon: <Plus />, hint: <Kbd>N</Kbd>, run: go(ROUTES.newEnvelope) },
      {
        id: 'shortcuts',
        group: 'Actions',
        label: 'Keyboard shortcuts',
        keywords: 'help keys',
        icon: <Keyboard />,
        hint: <Kbd>?</Kbd>,
        run: () => {
          onClose()
          onShowShortcuts()
        },
      },
    ]
    return [...actions, ...pages, ...views, ...settings]
  })()

  const q = query.trim().toLowerCase()
  const matched = q
    ? commands
        .filter((c) => `${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(q))
        .sort((a, b) => Number(!a.label.toLowerCase().startsWith(q)) - Number(!b.label.toLowerCase().startsWith(q)))
    : commands
  const envelopes: Command[] =
    q.length >= 2
      ? [
          ...(debounced.toLowerCase() === q
            ? (results.data?.items ?? []).map((e) => ({
                id: `env:${e.id}`,
                group: 'Envelopes' as const,
                label: e.title,
                icon: <FileText />,
                hint: <StatusBadge status={e.status} actionRequired={e.actionRequired} size="sm" />,
                run: go(envelopePath(e.id)),
              }))
            : []),
          {
            id: 'search',
            group: 'Envelopes',
            label: `Search envelopes for “${query.trim()}”`,
            icon: <Search />,
            hint: <CornerDownLeft size={14} aria-hidden />,
            run: go(dashboardSearch(query.trim())),
          },
        ]
      : []
  const items = [...envelopes, ...matched]
  const current = Math.min(active, Math.max(0, items.length - 1))

  useEffect(() => {
    document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: 'nearest' })
  }, [current, listId])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!items.length) return
      setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      items[current]?.run()
    }
  }

  let lastGroup = ''
  return (
    <dialog
      ref={ref}
      className="qs-cmdk"
      aria-label="Command menu"
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="qs-cmdk__field">
        <Search size={18} aria-hidden />
        <input
          autoFocus
          className="qs-cmdk__input"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={items.length ? `${listId}-${current}` : undefined}
          aria-autocomplete="list"
          aria-label="Search envelopes or jump to"
          placeholder="Search envelopes or jump to…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
        />
        <Kbd>Esc</Kbd>
      </div>
      <ul id={listId} role="listbox" className="qs-cmdk__list" aria-label="Results">
        {items.map((c, i) => {
          const heading = c.group !== lastGroup ? c.group : null
          lastGroup = c.group
          return (
            <li key={c.id} role="presentation">
              {heading && (
                <div className="qs-cmdk__group" aria-hidden>
                  {heading}
                </div>
              )}
              <div
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                className={cx('qs-cmdk__item', i === current && 'is-active')}
                onMouseMove={() => i !== current && setActive(i)}
                onClick={c.run}
              >
                <span className="qs-cmdk__icon" aria-hidden>
                  {c.icon}
                </span>
                <span className="qs-cmdk__label">{c.label}</span>
                {c.hint && <span className="qs-cmdk__hint">{c.hint}</span>}
              </div>
            </li>
          )
        })}
        {!items.length && (
          <li role="presentation" className="qs-cmdk__empty">
            Nothing matches “{query.trim()}”.
          </li>
        )}
      </ul>
      <div className="qs-cmdk__foot" aria-hidden>
        <span>
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> to move
        </span>
        <span>
          <Kbd>↵</Kbd> to open
        </span>
        {results.isFetching && <span className="qs-cmdk__busy">Searching…</span>}
      </div>
    </dialog>
  )
}
