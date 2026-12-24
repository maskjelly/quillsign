import type {
  CreateOrgAuditSinkRequest,
  OrgAuditChainStatus,
  OrgAuditEventTypes,
  OrgAuditList,
  OrgAuditOutcome,
  OrgAuditSink,
  OrgAuditSinkList,
  OrgAuditSinkTestResult,
  OrgAuditSinkWithSecret,
  UpdateOrgAuditSinkRequest,
} from '@quillsign/core'
import { api, buildUrl, seg } from '../community'

// Organization audit log API (decision commercial:org-audit, ee/server/src/org-audit/routes.ts). Owners/admins.

export interface AuditFilters {
  /** Exact types and area wildcards ('auth.*'). */
  types: string[]
  outcome: OrgAuditOutcome | null
  /** Actor user / API key ids. */
  actors: string[]
  from: string | null
  to: string | null
  q: string
}

export const EMPTY_FILTERS: AuditFilters = { types: [], outcome: null, actors: [], from: null, to: null, q: '' }

export function filterQuery(f: AuditFilters) {
  return {
    type: f.types.join(',') || undefined,
    outcome: f.outcome ?? undefined,
    actor: f.actors.join(',') || undefined,
    from: f.from ?? undefined,
    to: f.to ?? undefined,
    q: f.q.trim() || undefined,
  }
}

export const auditKeys = {
  all: ['ee', 'audit-log'] as const,
  list: (f: AuditFilters) => ['ee', 'audit-log', 'list', f] as const,
  types: ['ee', 'audit-log', 'types'] as const,
  verify: ['ee', 'audit-log', 'verify'] as const,
  sinks: ['ee', 'audit-log', 'sinks'] as const,
}

export const PAGE_SIZE = 50

export const listAuditEvents = (f: AuditFilters, cursor?: string) =>
  api.get<OrgAuditList>('/ee/audit-log', { query: { ...filterQuery(f), cursor, limit: PAGE_SIZE } })
export const getAuditEventTypes = () => api.get<OrgAuditEventTypes>('/ee/audit-log/event-types')
export const verifyAuditChain = () => api.get<OrgAuditChainStatus>('/ee/audit-log/verify')
/** Plain download link (cookie auth) with the current filters. */
export const exportUrl = (f: AuditFilters, format: 'csv' | 'jsonl') => buildUrl('/ee/audit-log/export', { ...filterQuery(f), format })

export const listSinks = () => api.get<OrgAuditSinkList>('/ee/audit-log/sinks')
export const createSink = (body: CreateOrgAuditSinkRequest) => api.post<OrgAuditSinkWithSecret>('/ee/audit-log/sinks', body)
export const updateSink = (id: string, body: UpdateOrgAuditSinkRequest) => api.patch<OrgAuditSink>(`/ee/audit-log/sinks/${seg(id)}`, body)
export const deleteSink = (id: string) => api.del(`/ee/audit-log/sinks/${seg(id)}`)
export const rotateSinkSecret = (id: string) => api.post<OrgAuditSinkWithSecret>(`/ee/audit-log/sinks/${seg(id)}/rotate-secret`)
export const testSink = (id: string) => api.post<OrgAuditSinkTestResult>(`/ee/audit-log/sinks/${seg(id)}/test`)
