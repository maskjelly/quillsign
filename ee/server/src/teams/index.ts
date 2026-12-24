import type { AppEnv, Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import { invitationRoutes, teamsRoutes } from './routes'
import { teamAuditEvents, teamInvitations, teamMemberRemovals, teamSettings } from './schema'
import { createEnvelopeAccessHook } from './service'

// Teams (task #59, decision commercial:teams-api): members and roles, email invitations, seats, member
// envelope sharing and the membership audit trail.

export const teamsSchema = { teamSettings, teamInvitations, teamAuditEvents, teamMemberRemovals }

export function registerTeams(app: Hono<AppEnv>, deps: Deps): void {
  // Which envelopes members/viewers see and change (owners/admins: all). Read by community loadEnvelopeFor + list.
  deps.hooks.envelopeAccess = createEnvelopeAccessHook(deps)
  app.route('/api/ee/teams', teamsRoutes(deps))
  app.route('/api/ee/invitations', invitationRoutes(deps))
}
