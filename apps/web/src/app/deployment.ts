import { useQuery } from '@tanstack/react-query'
import { getHealth } from '../lib/api'

/**
 * Deployment mode of the server this page talks to ('cloud' = Quillsign Cloud, 'selfhost' = anyone else's
 * instance), from the public GET /api/health, so it also works for signed-out visitors (marketing pages,
 * signup). Unlike isSelfHosted(entitlements) it needs no session. undefined while loading or on error:
 * callers that show cloud-only content (legal links) should treat that as "not cloud".
 */
export function useDeploymentMode(): 'cloud' | 'selfhost' | undefined {
  const { data } = useQuery({ queryKey: ['health'], queryFn: getHealth, staleTime: Infinity, retry: false })
  return data?.mode
}

export function useIsCloud(): boolean {
  return useDeploymentMode() === 'cloud'
}
