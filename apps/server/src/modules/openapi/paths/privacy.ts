import { deleteAccountRequestSchema } from '@quillsign/core/api/schemas'
import { z } from 'zod'
import type { ApiFragment } from '../types'

// Privacy rights (task #113): account data export and account deletion. Browser session only.

const blocker = z.object({
  code: z.enum(['sole_owner', 'legal_hold', 'last_instance_admin']),
  message: z.string(),
  workspaceId: z.string().optional(),
  workspaceName: z.string().optional(),
  count: z.number().int().optional(),
})

export const privacyFragment: ApiFragment = {
  operations: [
    {
      method: 'get', path: '/api/account/export', tag: 'Account', auth: 'session',
      summary: 'Export my data',
      description: 'The account\'s personal data as a JSON attachment: profile, workspaces, sessions, API keys, templates, envelopes the user sent (metadata, documents\' hashes, recipients), envelopes sent to the user (only their own part), and the audit events of those envelopes (for received envelopes, only the user\'s own events). No document bytes.',
      responses: { 200: { file: { contentType: 'application/json', description: 'AccountExport document (format quillsign.account-export, version 1).' } } },
      errors: ['rate_limited'],
    },
    {
      method: 'get', path: '/api/account/deletion', tag: 'Account', auth: 'session',
      summary: 'Preview account deletion',
      description: 'What deleting the account would do, and anything that blocks it (sole owner of a shared workspace, legal hold, last instance administrator).',
      responses: { 200: { json: 'AccountDeletionPreview', description: 'Effects and blockers.' } },
    },
    {
      method: 'delete', path: '/api/account', tag: 'Account', auth: 'session',
      summary: 'Delete my account',
      description: 'Re-authenticated with the account email and password. Deletes drafts and voids envelopes out for signature in workspaces nobody else uses, revokes API keys and sessions, leaves every workspace, and anonymizes the profile ("Deleted user"). Sent envelopes stay for the other parties: their audit trail is unchanged and gains a user.deleted event. Refused while a blocker applies (409 conflict, or 409 legal_hold; details.blockers).',
      body: { json: 'DeleteAccountRequest' },
      responses: { 204: { empty: 'Account deleted; session cookie cleared.' } },
      errors: ['conflict', 'legal_hold', 'rate_limited'],
    },
  ],
  requestSchemas: { DeleteAccountRequest: deleteAccountRequestSchema },
  responseSchemas: {
    AccountDeletionPreview: z.object({
      canDelete: z.boolean(),
      blockers: z.array(blocker),
      draftsToDelete: z.number().int(),
      envelopesToVoid: z.number().int(),
      envelopesKept: z.number().int(),
      workspacesToLeave: z.number().int(),
    }),
  },
}
