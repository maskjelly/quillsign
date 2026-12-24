import type { ComponentType } from 'react'
import type { RouteObject } from 'react-router'

/**
 * Commercial (ee/) web routes, discovered at build time (docs/ARCHITECTURE.md §9.3).
 * import.meta.glob keeps the community build working when ee/ is deleted: the glob is simply empty.
 * Each ee/web/src/routes/*.tsx module exports `path` (absolute, e.g. '/settings/branding') and a default
 * React component; optionally `nav` for the shell. Modules load as separate chunks.
 */
export interface EeRouteModule {
  path: string
  default: ComponentType
  nav?: { label: string; section: 'settings' | 'main' }
}

const modules = import.meta.glob<EeRouteModule>('../../../../ee/web/src/routes/*.tsx')

export type EeNavEntry = NonNullable<EeRouteModule['nav']> & { path: string }
let eeNav: EeNavEntry[] = []
/** Nav entries contributed by ee route modules (read by AppShell and SettingsPage). */
export const getEeNav = (section?: EeNavEntry['section']): EeNavEntry[] =>
  section ? eeNav.filter((n) => n.section === section) : eeNav

/** Resolve the ee routes once at startup (before the router is created). Never throws. */
export async function loadEeRoutes(): Promise<{ routes: RouteObject[]; nav: NonNullable<EeRouteModule['nav'] & { path: string }>[] }> {
  try {
    const loaded = await Promise.all(Object.values(modules).map((load) => load()))
    eeNav = loaded.flatMap((m) => (m.nav ? [{ ...m.nav, path: m.path }] : []))
    return { routes: loaded.map((m) => ({ path: m.path, Component: m.default })), nav: eeNav }
  } catch (err) {
    console.error('Commercial modules failed to load; continuing without them.', err)
    return { routes: [], nav: [] }
  }
}
