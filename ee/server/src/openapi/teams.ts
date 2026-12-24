import type {
  InvitationPreview, TeamAuditEvent, TeamAuditLog, TeamAuditType, TeamInvitation, TeamMember, TeamOverview,
} from '@quillsign/core'
import type { ApiFragment, OperationSpec } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { auditQuerySchema, changeRoleSchema, inviteSchema, tokenBodySchema, updateTeamSchema } from '../teams/validation'

// API description of the ee teams routes (decision platform:openapi, ee/server/src/teams/routes.ts).
// Granting access needs the `teams` entitlement; taking access away never does.

const operations: OperationSpec[] = [
  {
    method: 'get', path: '/api/ee/teams/:workspaceId', tag: 'Teams', auth: 'user',
    summary: 'Get a team overview',
    description: 'Members, seats and settings, for any member of the workspace. Pending invitations are included for owners and admins only (empty otherwise). Readable without the `teams` entitlement (`entitled` is false). An API key can read only its own workspace; other workspaces are 404.',
    responses: { 200: { json: 'TeamOverview', description: 'The workspace team.' } },
  },
  {
    method: 'patch', path: '/api/ee/teams/:workspaceId', tag: 'Teams', auth: 'session', feature: 'teams',
    summary: 'Update team settings',
    description: 'Owner or admin. Change the workspace name and/or what members may do with envelopes they did not create; send at least one field. Personal workspaces are refused (`invalid_state`).',
    body: { json: 'TeamUpdateRequest' },
    responses: { 200: { json: 'TeamOverview', description: 'The updated team.' } },
    errors: ['invalid_state'],
  },
  {
    method: 'get', path: '/api/ee/teams/:workspaceId/audit', tag: 'Teams', auth: 'user',
    summary: 'Get the membership audit trail',
    description: 'Owner or admin. Hash-chained events, oldest first. Pass the last `seq` received as `afterSeq` for the next page (`limit` defaults to 100). The whole chain is verified on every call.',
    query: 'TeamAuditQuery',
    responses: { 200: { json: 'TeamAuditLog', description: 'A page of events and the chain check.' } },
    errors: ['forbidden'],
  },
  {
    method: 'get', path: '/api/ee/teams/:workspaceId/invitations', tag: 'Teams', auth: 'user',
    summary: 'List invitations',
    description: 'Owner or admin. Pending invitations first, then up to 50 closed ones (accepted, revoked, expired); each group newest first.',
    responses: { 200: { json: 'TeamInvitationList', description: 'Invitations of the workspace.' } },
    errors: ['forbidden'],
  },
  {
    method: 'post', path: '/api/ee/teams/:workspaceId/invitations', tag: 'Teams', auth: 'session', feature: 'teams',
    summary: 'Invite a member',
    description: 'Owner or admin. Emails a link that is valid for 7 days. Members and pending invitations count against the plan\'s seats (`quota_exceeded` when full). `conflict` if the address is already a member or has a pending invitation. The invitation is created even if the email fails (`emailSent` false). Rate limited per inviter, together with resends.',
    body: { json: 'TeamInviteRequest' },
    responses: { 201: { json: 'TeamInvitationSent', description: 'The new invitation.' } },
    errors: ['conflict', 'invalid_state', 'quota_exceeded', 'rate_limited'],
  },
  {
    method: 'delete', path: '/api/ee/teams/:workspaceId/invitations/:invitationId', tag: 'Teams', auth: 'session',
    summary: 'Revoke an invitation',
    description: 'Owner or admin. Allowed without the entitlement. Revoking an already revoked invitation succeeds; an accepted one is `invalid_state` (remove the member instead).',
    responses: { 204: { empty: 'Revoked.' } },
    errors: ['invalid_state'],
  },
  {
    method: 'post', path: '/api/ee/teams/:workspaceId/invitations/:invitationId/resend', tag: 'Teams', auth: 'session', feature: 'teams',
    summary: 'Resend an invitation',
    description: 'Owner or admin. Sends a new link valid for 7 days; the previous link stops working. An expired invitation can be resent if a seat is free; accepted or revoked ones cannot.',
    body: 'emptyJson',
    responses: { 200: { json: 'TeamInvitationSent', description: 'The renewed invitation.' } },
    errors: ['conflict', 'invalid_state', 'quota_exceeded', 'rate_limited', 'validation_failed', 'bad_request'],
  },
  {
    method: 'patch', path: '/api/ee/teams/:workspaceId/members/:userId', tag: 'Teams', auth: 'session',
    summary: 'Change a member\'s role',
    description: 'Owners may change anyone; admins may change members and viewers (not to owner). Anyone may lower their own role. The last owner cannot be demoted (`invalid_state`). Raising a role needs the `teams` entitlement; lowering it does not.',
    body: { json: 'TeamChangeRoleRequest' },
    responses: { 200: { json: 'TeamMember', description: 'The member with the new role.' } },
    errors: ['feature_locked', 'invalid_state'],
  },
  {
    method: 'delete', path: '/api/ee/teams/:workspaceId/members/:userId', tag: 'Teams', auth: 'session',
    summary: 'Remove a member',
    description: 'Owners may remove anyone else; admins may remove members and viewers. To remove yourself use the leave endpoint. Allowed without the entitlement.',
    responses: { 204: { empty: 'Removed.' } },
    errors: ['invalid_state'],
  },
  {
    method: 'post', path: '/api/ee/teams/:workspaceId/leave', tag: 'Teams', auth: 'session',
    summary: 'Leave a workspace',
    description: 'Any member except the last owner. Personal workspaces cannot be left (`invalid_state`). Allowed without the entitlement.',
    body: 'emptyJson',
    responses: { 204: { empty: 'Left the workspace.' } },
    errors: ['invalid_state', 'validation_failed', 'bad_request'],
  },
  {
    method: 'post', path: '/api/ee/invitations/preview', tag: 'Teams', auth: 'public',
    summary: 'Preview an invitation',
    description: 'The token from the emailed link is the credential and is sent in the body. Returns the invitation\'s status, including expired, revoked and accepted ones.',
    body: { json: 'TeamInvitationTokenRequest' },
    responses: { 200: { json: 'TeamInvitationPreview', description: 'What the invitation offers.' } },
    errors: ['token_invalid', 'rate_limited'],
  },
  {
    method: 'post', path: '/api/ee/invitations/accept', tag: 'Teams', auth: 'session',
    summary: 'Accept an invitation',
    description: 'The signed-in account\'s email must match the invited address (`forbidden` otherwise). Joins the workspace and makes it the session\'s active workspace. Repeating the call as the user who accepted succeeds. Because the link was mailed to that address, accepting also confirms the account\'s email if it was unconfirmed (org audit `auth.email_verified`). Accepting a pending invitation needs the workspace\'s `teams` entitlement and a free seat.',
    body: { json: 'TeamInvitationTokenRequest' },
    responses: { 200: { json: 'AuthSession', description: 'The session, now in the joined workspace.' } },
    errors: ['token_invalid', 'token_expired', 'feature_locked', 'quota_exceeded', 'rate_limited'],
  },
]

// ---- schemas ----
const id = z.string().meta({ description: 'Opaque id.' })
const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
const sha256 = z.string().meta({ description: 'SHA-256 as hex.' })
const role = z.enum(['owner', 'admin', 'member', 'viewer'])
const inviteRole = z.enum(['admin', 'member', 'viewer'])
const invitationStatus = z.enum(['pending', 'accepted', 'revoked', 'expired'])

const AUDIT_TYPES = [
  'team.member_invited', 'team.invitation_resent', 'team.invitation_revoked', 'team.invitation_accepted',
  'team.member_role_changed', 'team.member_removed', 'team.member_left', 'team.settings_changed',
] as const satisfies readonly TeamAuditType[]

const TeamMemberSchema = z.object({
  userId: id,
  name: z.string(),
  email: z.string(),
  role,
  joinedAt: dateTime,
}) satisfies z.ZodType<TeamMember>

const invitationShape = {
  id,
  email: z.string(),
  role: inviteRole,
  status: invitationStatus,
  invitedBy: z.object({ userId: id, name: z.string() }).nullable(),
  createdAt: dateTime,
  expiresAt: dateTime,
  acceptedAt: dateTime.nullable(),
}
const TeamInvitationSchema = z.object(invitationShape) satisfies z.ZodType<TeamInvitation>
const TeamInvitationSentSchema = z.object({
  ...invitationShape,
  emailSent: z.boolean().meta({ description: 'False when the email could not be sent; resend the invitation.' }),
}) satisfies z.ZodType<TeamInvitation & { emailSent: boolean }>
const TeamInvitationListSchema = z.object({ items: z.array(TeamInvitationSchema) }) satisfies z.ZodType<{ items: TeamInvitation[] }>

const TeamOverviewSchema = z.object({
  workspace: z.object({ id, name: z.string(), kind: z.enum(['personal', 'team']) }),
  myRole: role,
  entitled: z.boolean().meta({ description: 'False when the plan lacks `teams`.' }),
  members: z.array(TeamMemberSchema),
  invitations: z.array(TeamInvitationSchema),
  seats: z.object({
    used: z.number().int().meta({ description: 'Members plus pending invitations.' }),
    members: z.number().int(),
    pendingInvitations: z.number().int(),
    limit: z.number().int().nullable().meta({ description: 'Null means no per-workspace limit.' }),
  }),
  settings: z.object({
    memberEnvelopeAccess: z.enum(['edit_all', 'view_all', 'own']).meta({
      description: 'What members may do with envelopes they did not create: see and change all, see all, or see only their own.',
    }),
  }),
}) satisfies z.ZodType<TeamOverview>

const TeamAuditEventSchema = z.object({
  seq: z.number().int(),
  type: z.enum(AUDIT_TYPES),
  actor: z.object({ userId: id.nullable(), label: z.string() }),
  target: z.object({ userId: id.nullable(), email: z.string().nullable() }),
  data: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: dateTime,
  hash: sha256,
}) satisfies z.ZodType<TeamAuditEvent>
const TeamAuditLogSchema = z.object({
  items: z.array(TeamAuditEventSchema),
  chainValid: z.boolean(),
  headHash: sha256,
}) satisfies z.ZodType<TeamAuditLog>

const TeamInvitationPreviewSchema = z.object({
  workspaceName: z.string(),
  invitedByName: z.string().nullable(),
  email: z.string(),
  role: inviteRole,
  status: invitationStatus,
  expiresAt: dateTime,
  accountExists: z.boolean().meta({ description: 'Whether an account with this email exists (sign in, or create one).' }),
}) satisfies z.ZodType<InvitationPreview>

export const teamsFragment: ApiFragment = {
  operations,
  requestSchemas: {
    TeamUpdateRequest: updateTeamSchema,
    TeamInviteRequest: inviteSchema,
    TeamChangeRoleRequest: changeRoleSchema,
    TeamInvitationTokenRequest: tokenBodySchema,
    TeamAuditQuery: auditQuerySchema,
  },
  responseSchemas: {
    TeamOverview: TeamOverviewSchema,
    TeamMember: TeamMemberSchema,
    TeamInvitation: TeamInvitationSchema,
    TeamInvitationSent: TeamInvitationSentSchema,
    TeamInvitationList: TeamInvitationListSchema,
    TeamAuditEvent: TeamAuditEventSchema,
    TeamAuditLog: TeamAuditLogSchema,
    TeamInvitationPreview: TeamInvitationPreviewSchema,
  },
}
