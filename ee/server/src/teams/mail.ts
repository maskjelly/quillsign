import type { InviteRole } from '@quillsign/core'
import { renderEmail, type Deps, type MailMessage } from '@quillsign/server/plugin-api'

// Team invitation email (task #59). The link carries the token in the query string so request logs redact
// it (platform/logger redactPath); the web route /invite reads it and calls POST /api/ee/invitations/*.

const ROLE_LABEL: Record<InviteRole, string> = { admin: 'an admin', member: 'a member', viewer: 'a viewer' }

export function invitationUrl(appUrl: string, token: string): string {
  return `${appUrl}/invite?token=${encodeURIComponent(token)}`
}

export function teamInvitationMail(
  config: Deps['config'],
  input: { to: string; workspaceName: string; inviterName: string; role: InviteRole; token: string; expiresAt: Date },
): MailMessage {
  const url = invitationUrl(config.appUrl, input.token)
  const expires = input.expiresAt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
  const { html, text } = renderEmail({
    preheader: `${input.inviterName} invited you to ${input.workspaceName} on Quillsign.`,
    headline: `Join ${input.workspaceName} on Quillsign`,
    paragraphs: [
      `${input.inviterName} invited you to join the ${input.workspaceName} workspace as ${ROLE_LABEL[input.role]}.`,
      `Members of a workspace share its envelopes and templates. The invitation is for ${input.to} and expires on ${expires}.`,
    ],
    button: { label: 'Accept invitation', url },
    footer: [
      'You got this email because a workspace admin invited this address. If you did not expect it, ignore it: nothing changes until you accept.',
      'Do not forward this email: the link lets anyone with this address join the workspace.',
    ],
  })
  return {
    to: input.to,
    subject: `${input.inviterName} invited you to ${input.workspaceName} on Quillsign`,
    html,
    text,
    meta: { kind: 'team_invitation', links: { accept: url } },
  }
}
