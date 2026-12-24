import { useSyncExternalStore } from 'react'

/** Live CSS media query match. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mql = matchMedia(query)
      mql.addEventListener('change', cb)
      return () => mql.removeEventListener('change', cb)
    },
    () => matchMedia(query).matches,
    () => false,
  )
}

/** Below the md breakpoint (760px): phone layout. */
export const PHONE_QUERY = '(max-width: 759.98px)'

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
