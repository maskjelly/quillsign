import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { getHealth } from '../../lib/api'

// Self-host first administrator (task #120, decisions backend:admin-bootstrap + frontend:admin-setup-hint).
// GET /api/health says adminSetupRequired while a self-hosted server has no administrator yet.

const HEALTH_KEY = ['health'] as const

/** True only on a self-hosted server that still needs its first administrator. */
export function useAdminSetupRequired(): boolean {
  const { data } = useQuery({ queryKey: HEALTH_KEY, queryFn: getHealth, staleTime: Infinity, retry: false })
  return data?.mode === 'selfhost' && data.adminSetupRequired === true
}

/** Re-read /api/health after an administrator was created (hides the setup prompts). */
export function useRefreshAdminSetup() {
  const client = useQueryClient()
  return useCallback(() => client.invalidateQueries({ queryKey: HEALTH_KEY }), [client])
}

/** Server message for a refused token, or a calm default. */
export const SETUP_TOKEN_INVALID = 'This setup token is not valid.'
