import type { AuthSession, Entitlements, FeatureKey } from '@quillsign/core'
import { lowestPlanWith, PLANS } from '@quillsign/core/plans'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { ToastProvider } from '../ui/Toast'
import { getEntitlements, getMe, isApiClientError, logout as apiLogout, setCsrfToken } from './api'

// Session + entitlements state for the signed-in app (docs/ARCHITECTURE.md §12). Owner: frontend-shell (#38).

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => !isApiClientError(err) && count < 2,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
})

export const sessionKey = ['auth', 'me'] as const
export const entitlementsKey = ['entitlements'] as const

interface SessionContextValue {
  /** undefined while loading, null when signed out. */
  session: AuthSession | null | undefined
  isLoading: boolean
  /** Store a session returned by signup/login/reset/activate. */
  setSession: (session: AuthSession | null) => void
  signOut: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)

async function fetchSession(): Promise<AuthSession | null> {
  try {
    return await getMe()
  } catch (err) {
    if (isApiClientError(err) && err.status === 401) return null
    throw err
  }
}

function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const query = useQuery({ queryKey: sessionKey, queryFn: fetchSession, staleTime: 5 * 60_000 })
  const session = query.isError ? null : query.data

  useEffect(() => setCsrfToken(session?.csrfToken ?? null), [session])

  const setSession = useCallback(
    (next: AuthSession | null) => {
      setCsrfToken(next?.csrfToken ?? null)
      client.setQueryData(sessionKey, next)
      void client.invalidateQueries({ queryKey: entitlementsKey })
    },
    [client],
  )

  const signOut = useCallback(async () => {
    try {
      await apiLogout()
    } finally {
      setCsrfToken(null)
      client.setQueryData(sessionKey, null)
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== sessionKey[0] })
    }
  }, [client])

  const value = useMemo(
    () => ({ session, isLoading: query.isPending, setSession, signOut }),
    [session, query.isPending, setSession, signOut],
  )
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <ToastProvider>{children}</ToastProvider>
      </SessionProvider>
    </QueryClientProvider>
  )
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession must be used inside <AppProviders>')
  return ctx
}

/** Entitlements of the active workspace; disabled while signed out. */
export function useEntitlements() {
  const { session } = useSession()
  return useQuery<Entitlements>({
    queryKey: [...entitlementsKey, session?.activeWorkspaceId],
    queryFn: getEntitlements,
    enabled: !!session,
  })
}

/** Does the active workspace have `feature`? false while loading or signed out. */
export function useFeature(feature: FeatureKey): { enabled: boolean; isLoading: boolean; unlockPlan: string } {
  const { data, isLoading } = useEntitlements()
  return { enabled: !!data?.features[feature], isLoading, unlockPlan: PLANS[lowestPlanWith(feature)].name }
}
