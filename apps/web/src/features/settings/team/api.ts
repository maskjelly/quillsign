import type {
  ChangeRoleRequest, InviteMemberRequest, TeamAuditLog, TeamInvitation, TeamMember, TeamOverview, UpdateTeamRequest,
} from '@quillsign/core'
import { api, seg } from '../../../lib/api'

// Teams (ee): decision commercial:teams-api. Community builds return 404 for /api/ee/*.
const base = (wsId: string) => `/ee/teams/${seg(wsId)}`

export const getTeam = (wsId: string) => api.get<TeamOverview>(base(wsId))
export const updateTeam = (wsId: string, body: UpdateTeamRequest) => api.patch<TeamOverview>(base(wsId), body)
export const inviteMember = (wsId: string, body: InviteMemberRequest) => api.post<TeamInvitation & { emailSent: boolean }>(`${base(wsId)}/invitations`, body)
export const resendInvitation = (wsId: string, id: string) => api.post<TeamInvitation & { emailSent?: boolean }>(`${base(wsId)}/invitations/${seg(id)}/resend`, {})
export const revokeInvitation = (wsId: string, id: string) => api.del(`${base(wsId)}/invitations/${seg(id)}`)
export const changeMemberRole = (wsId: string, userId: string, body: ChangeRoleRequest) => api.patch<TeamMember>(`${base(wsId)}/members/${seg(userId)}`, body)
export const removeMember = (wsId: string, userId: string) => api.del(`${base(wsId)}/members/${seg(userId)}`)
export const leaveTeam = (wsId: string) => api.post<void>(`${base(wsId)}/leave`, {})
export const getTeamAudit = (wsId: string, opts: { afterSeq?: number; limit?: number } = {}) =>
  api.get<TeamAuditLog>(`${base(wsId)}/audit`, { query: opts })

export const teamKey = (wsId: string) => ['ee', 'team', wsId] as const
export const teamAuditKey = (wsId: string) => ['ee', 'team', wsId, 'audit'] as const
