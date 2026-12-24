import { useQuery } from '@tanstack/react-query'
import { getAuditTrail, getEnvelope } from '../../lib/api'

// Query keys for one envelope, shared by the builder and the detail page. Everything lives under
// ['envelopes'] so invalidating that prefix also refreshes the dashboard list.
export const envelopeKey = (id: string) => ['envelopes', 'detail', id] as const
export const auditKey = (id: string) => ['envelopes', 'audit', id] as const

export const useEnvelope = (id: string) => useQuery({ queryKey: envelopeKey(id), queryFn: () => getEnvelope(id), staleTime: 5_000 })
export const useAuditTrail = (id: string, enabled = true) =>
  useQuery({ queryKey: auditKey(id), queryFn: () => getAuditTrail(id), enabled, staleTime: 5_000 })
