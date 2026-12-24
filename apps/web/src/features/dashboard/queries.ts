import type { EnvelopeListView, ListEnvelopesQuery } from '@quillsign/core'
import { useQuery } from '@tanstack/react-query'
import { listEnvelopes } from '../../lib/api'
import { useSession } from '../../lib/session'

/** Query keys for envelope lists; invalidate ['envelopes'] after any envelope mutation. */
export const envelopesKey = ['envelopes'] as const
export const envelopeListKey = (q: ListEnvelopesQuery) => [...envelopesKey, 'list', q] as const

/** Lists are counted up to this many; above it the badge shows "50+". */
export const COUNT_LIMIT = 50

/** Count of envelopes in a view (first page only); used by the shell nav and the dashboard filter row. */
export function useEnvelopeCount(view: Extract<EnvelopeListView, 'action_required' | 'waiting'>) {
  const { session } = useSession()
  const query: ListEnvelopesQuery = { view, limit: COUNT_LIMIT }
  const q = useQuery({
    queryKey: envelopeListKey(query),
    queryFn: () => listEnvelopes(query),
    enabled: !!session,
    staleTime: 30_000,
  })
  const count = q.data?.items.length
  return {
    count,
    label: count === undefined ? undefined : q.data?.nextCursor ? `${COUNT_LIMIT}+` : String(count),
    isLoading: q.isPending,
    isError: q.isError,
  }
}
