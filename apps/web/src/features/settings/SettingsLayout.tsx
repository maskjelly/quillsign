import type { ReactNode } from 'react'
import { lowestPlanWith, PLANS } from '@quillsign/core/plans'
import { NavLink, useNavigate } from 'react-router'
import { getEeNav } from '../../app/ee'
import { isSelfHosted } from '../../app/edition'
import { settingsPath } from '../../app/routes'
import { useEntitlements } from '../../lib/session'
import { cx, PlanBadge, Select } from '../../ui'
import { SECTIONS } from './sections'
import './settings.css'

/**
 * Settings frame: title, sub-nav (rail ≥760, select below) and a 680px content column.
 * Exported so ee settings routes (ee/web/src/routes/*) can render inside the same frame.
 */
export function SettingsLayout({ active, children }: { active: string; children: ReactNode }) {
  const { data } = useEntitlements()
  const navigate = useNavigate()
  const ee = getEeNav('settings').filter((n) => !SECTIONS.some((s) => settingsPath(s.id) === n.path))
  const items = [
    ...SECTIONS.map((s) => {
      const locked = !!s.feature && !!data && !data.features[s.feature]
      const plan = s.feature ? (isSelfHosted(data) ? 'Enterprise' : PLANS[lowestPlanWith(s.feature)].name) : undefined
      return { id: s.id, label: s.label, to: settingsPath(s.id), badge: locked ? plan : undefined }
    }),
    ...ee.map((n) => ({ id: n.path, label: n.label, to: n.path, badge: undefined as string | undefined })),
  ]
  return (
    <div className="qs-page qs-settings">
      <header className="qs-page__head">
        <h1 className="qs-page__title">Settings</h1>
      </header>
      <div className="qs-settings__grid">
        <nav className="qs-settings__nav" aria-label="Settings sections">
          <ul>
            {items.map((i) => (
              <li key={i.id}>
                <NavLink to={i.to} className={({ isActive }) => cx('qs-settings__link', (isActive || i.id === active) && 'is-active')}>
                  <span>{i.label}</span>
                  {i.badge && <PlanBadge plan={i.badge} />}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="qs-settings__mobile-nav">
          <Select
            label="Section"
            hideLabel
            value={items.find((i) => i.id === active)?.to ?? settingsPath(active)}
            onChange={(e) => navigate(e.target.value)}
            options={items.map((i) => ({ value: i.to, label: i.badge ? `${i.label} (${i.badge})` : i.label }))}
          />
        </div>
        <div className="qs-settings__content">{children}</div>
      </div>
    </div>
  )
}

/** Section heading + description, optional PlanBadge (DESIGN.md §5.9). */
export function SectionHeader({ title, description, plan }: { title: string; description: string; plan?: string }) {
  return (
    <header className="qs-settings__section-head">
      <h2>
        {title} {plan && <PlanBadge plan={plan} />}
      </h2>
      <p>{description}</p>
    </header>
  )
}

/** Group inside a section with its own heading. */
export function SettingsGroup({ title, description, children, className }: { title: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('qs-settings__group', className)}>
      <h3>{title}</h3>
      {description && <p className="qs-settings__group-desc">{description}</p>}
      {children}
    </section>
  )
}
