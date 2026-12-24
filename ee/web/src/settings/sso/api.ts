import { api, seg } from '../community'
import type { SsoConnectionInput, SsoConnectionResponse } from '../../../../server/src/sso/types'

// SSO admin API (decision commercial:sso-api). Acts on the active workspace; owners and admins only.
export type { SsoConnectionInput, SsoConnectionResponse, SsoConnectionView, SsoDefaultRole, SsoDomainView } from '../../../../server/src/sso/types'

export const ssoKey = ['ee', 'sso', 'connection'] as const

export const getSsoConnection = () => api.get<SsoConnectionResponse>('/ee/sso/connection')
export const saveSsoConnection = (input: SsoConnectionInput) => api.put<SsoConnectionResponse>('/ee/sso/connection', input)
export const deleteSsoConnection = () => api.del('/ee/sso/connection')
export const addSsoDomain = (domain: string) => api.post<SsoConnectionResponse>('/ee/sso/connection/domains', { domain })
export const verifySsoDomain = (domain: string, method: 'dns' | 'instance_admin' = 'dns') =>
  api.post<SsoConnectionResponse>(`/ee/sso/connection/domains/${seg(domain)}/verify`, { method })
export const removeSsoDomain = (domain: string) => api.del<SsoConnectionResponse>(`/ee/sso/connection/domains/${seg(domain)}`)
