import { lazy, Suspense, type ComponentType } from 'react'

/**
 * ee route modules are all loaded before the router starts (apps/web/src/app/ee.ts), so they stay tiny:
 * the page itself (and its CSS) loads on first visit.
 */
export function lazyPage(load: () => Promise<{ default: ComponentType }>): ComponentType {
  const Page = lazy(load)
  return function LazyPage() {
    return (
      <Suspense fallback={<div className="qs-page" aria-busy="true" />}>
        <Page />
      </Suspense>
    )
  }
}
