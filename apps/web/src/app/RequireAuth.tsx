import { Navigate, Outlet, useLocation } from 'react-router'
import { useSession } from '../lib/session'

/** Redirects anonymous visitors to /login?next=<current path>. */
export function RequireAuth() {
  const { session, isLoading } = useSession()
  const location = useLocation()
  if (isLoading) return <div className="qs-route-loading" aria-busy="true" />
  if (!session) {
    const next = location.pathname + location.search
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />
  }
  return <Outlet />
}
