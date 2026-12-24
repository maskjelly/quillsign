import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, Ellipsis } from 'lucide-react'
import { Link } from 'react-router'
import { buttonClass } from './Button'
import { cx } from './cx'
import { Tooltip } from './Tooltip'

export interface MenuItem {
  label: string
  onSelect?: () => void
  /** In-app route. */
  to?: string
  /** Plain link (downloads). */
  href?: string
  download?: boolean | string
  icon?: ReactNode
  tone?: 'danger'
  disabled?: boolean
  /** Right-aligned extra, e.g. <PlanBadge> on a plan-locked item (stays legible when disabled). */
  trailing?: ReactNode
  /** Native hover hint, e.g. why the item is locked. */
  title?: string
  /** Single-choice menus (filters): renders a menuitemradio with a check on the chosen item. */
  checked?: boolean
}

export interface MenuProps {
  /** Accessible name of the trigger, e.g. "Actions for Lease renewal". */
  label: string
  items: MenuItem[]
  /** Trigger content; default is an ellipsis icon button. */
  trigger?: ReactNode
  align?: 'start' | 'end'
  /** md = 32px trigger; lg = 44×44 touch trigger (signer mobile, DESIGN.md touch targets). */
  size?: 'md' | 'lg'
  /** Extra classes on the trigger button. */
  triggerClassName?: string
  /** Drop the default trigger look (secondary button / icon button) so triggerClassName styles it alone. */
  unstyledTrigger?: boolean
  className?: string
}

/** Dropdown menu (DESIGN.md §4.1): arrows, Home/End, typeahead, Esc returns focus. Destructive items go last. */
export function Menu({ label, items, trigger, align = 'end', size = 'md', triggerClassName, unstyledTrigger, className }: MenuProps) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const menuId = useId()

  const close = (focusTrigger = true) => {
    setOpen(false)
    if (focusTrigger) btn.current?.focus()
  }

  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom > 240 || r.top < 240
    const top = below ? r.bottom + 4 : r.top - 4
    setPos(align === 'end' ? { top, right: window.innerWidth - r.right } : { top, left: r.left })
    list.current?.style.setProperty('--qs-menu-shift', below ? '0' : '-100%')
  }, [open, align])

  useEffect(() => {
    if (!open) return
    const first =
      list.current?.querySelector<HTMLElement>('[aria-checked=true]:not([aria-disabled=true])') ??
      list.current?.querySelector<HTMLElement>('[role^=menuitem]:not([aria-disabled=true])')
    first?.focus()
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!list.current?.contains(t) && !btn.current?.contains(t)) close(false)
    }
    const onScroll = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) close(false)
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', () => close(false), { once: true })
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  const onKey = (e: KeyboardEvent) => {
    const nodes = Array.from(list.current?.querySelectorAll<HTMLElement>('[role^=menuitem]:not([aria-disabled=true])') ?? [])
    const i = nodes.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Tab') close(false)
    else if (e.key === 'ArrowDown') {
      e.preventDefault()
      nodes[(i + 1) % nodes.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      nodes[(i - 1 + nodes.length) % nodes.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      nodes[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      nodes[nodes.length - 1]?.focus()
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const k = e.key.toLowerCase()
      const order = [...nodes.slice(i + 1), ...nodes.slice(0, i + 1)]
      order.find((n) => n.textContent?.trim().toLowerCase().startsWith(k))?.focus()
    }
  }

  const select = (item: MenuItem) => {
    if (item.disabled) return
    close()
    item.onSelect?.()
  }

  const triggerButton = (
    <button
      ref={btn}
      type="button"
      aria-label={trigger ? undefined : label}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      className={cx(
        !unstyledTrigger &&
          (trigger
            ? buttonClass({ variant: 'secondary', size: size === 'lg' ? 'lg' : 'sm' })
            : cx('qs-icon-btn', `qs-icon-btn--${size}`)),
        triggerClassName,
      )}
      onClick={() => setOpen((v) => !v)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' && !open) {
          e.preventDefault()
          setOpen(true)
        }
      }}
    >
      {trigger ?? <Ellipsis size={size === 'lg' ? 20 : 18} aria-hidden />}
    </button>
  )

  return (
    <span className={cx('qs-menu', className)}>
      {trigger || open ? triggerButton : <Tooltip content={label}>{triggerButton}</Tooltip>}
      {open &&
        createPortal(
          <div
            ref={list}
            id={menuId}
            role="menu"
            aria-label={label}
            className="qs-menu__list"
            style={{ top: pos?.top ?? -9999, left: pos?.left, right: pos?.right }}
            onKeyDown={onKey}
          >
            {items.map((item) => {
              const radio = item.checked !== undefined
              const cls = cx('qs-menu__item', item.tone === 'danger' && 'is-danger', radio && 'is-radio')
              const content = (
                <>
                  {item.icon && <span className="qs-menu__icon" aria-hidden>{item.icon}</span>}
                  <span className="qs-menu__label">{item.label}</span>
                  {item.trailing && <span className="qs-menu__trailing">{item.trailing}</span>}
                  {radio && <span className="qs-menu__check" aria-hidden>{item.checked && <Check />}</span>}
                </>
              )
              const common = {
                role: radio ? 'menuitemradio' : 'menuitem',
                'aria-checked': radio ? item.checked : undefined,
                tabIndex: -1,
                className: cls,
                'aria-disabled': item.disabled || undefined,
                title: item.title,
              } as const
              if (item.to && !item.disabled)
                return (
                  <Link key={item.label} to={item.to} {...common} onClick={() => select(item)}>
                    {content}
                  </Link>
                )
              if (item.href && !item.disabled)
                return (
                  <a key={item.label} href={item.href} download={item.download} {...common} onClick={() => select(item)}>
                    {content}
                  </a>
                )
              return (
                <button key={item.label} type="button" {...common} onClick={() => select(item)}>
                  {content}
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </span>
  )
}
