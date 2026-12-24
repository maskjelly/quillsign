import type { FeatureKey, WorkspaceRole } from '@quillsign/core'
import type { ComponentType, ReactElement } from 'react'
import type { RouteObject } from 'react-router'
import type { ShellRouteHandle } from './routes'

/** Icon for a nav entry: a Lucide component (preferred, e.g. `BarChart3`) or an element. */
export type EeNavIcon = ComponentType<{ 'aria-hidden'?: boolean | 'true' }> | ReactElement

export interface EeNavSpec {
  label: string
  section: 'settings' | 'main'
  /** Main nav only: Lucide icon. Falls back to a generic icon. */
  icon?: EeNavIcon
  /** Main nav only: sort key among ee entries (lower first). Community entries come first. Default 100. */
  order?: number
  /** Main nav only: entitlement behind the page; when the workspace lacks it the entry shows a PlanBadge. */
  feature?: FeatureKey
  /** Only these roles in the active workspace see the entry (rail, sheet, Cmd-K). Default: everyone. */
  roles?: readonly WorkspaceRole[]
}

/**
 * Commercial (ee/) web routes, discovered at build time (docs/ARCHITECTURE.md §9.3).
 * import.meta.glob keeps the community build working when ee/ is deleted: the glob is simply empty.
 * Each ee/web/src/routes/*.tsx module exports `path` (absolute, e.g. '/settings/branding') and a default
 * React component; optionally `nav` for the shell and `handle` (e.g. `{ chrome: 'focus' }` for a
 * full-screen workspace without the topbar/AppNav). Modules load as separate chunks.
 */
export interface EeRouteModule {
  path: string
  default: ComponentType
  nav?: EeNavSpec
  handle?: ShellRouteHandle
}

const modules = import.meta.glob<EeRouteModule>('../../../../ee/web/src/routes/*.tsx')

export type EeNavEntry = EeNavSpec & { path: string }
let eeNav: EeNavEntry[] = []
/** Nav entries contributed by ee route modules (read by AppShell and SettingsLayout), main entries sorted by `order`. */
export const getEeNav = (section?: EeNavEntry['section']): EeNavEntry[] =>
  section ? eeNav.filter((n) => n.section === section) : eeNav

/** Resolve the ee routes once at startup (before the router is created). Never throws. */
export async function loadEeRoutes(): Promise<{ routes: RouteObject[]; nav: EeNavEntry[] }> {
  try {
    const loaded = await Promise.all(Object.values(modules).map((load) => load()))
    eeNav = loaded
      .flatMap((m) => (m.nav ? [{ ...m.nav, path: m.path }] : []))
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.label.localeCompare(b.label))
    return { routes: loaded.map((m) => ({ path: m.path, Component: m.default, handle: m.handle })), nav: eeNav }
  } catch (err) {
    console.error('Commercial modules failed to load; continuing without them.', err)
    return { routes: [], nav: [] }
  }
}
