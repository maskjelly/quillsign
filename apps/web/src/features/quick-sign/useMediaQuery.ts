import { useSyncExternalStore } from 'react'

/** Live `matchMedia` result, e.g. useMediaQuery('(max-width: 760px)'). */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const mql = matchMedia(query)
      mql.addEventListener('change', notify)
      return () => mql.removeEventListener('change', notify)
    },
    () => matchMedia(query).matches,
    () => false,
  )
}
