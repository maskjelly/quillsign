import { z } from 'zod'

// Request schemas for /api/ee/teams and /api/ee/invitations (task #59). Mirror the types in @quillsign/core/api/teams.

const emailSchema = z.string().trim().toLowerCase().max(254, 'Email is too long.').pipe(z.email('Enter a valid email address.'))
const roleSchema = z.enum(['owner', 'admin', 'member', 'viewer'])

export const inviteSchema = z.object({ email: emailSchema, role: z.enum(['admin', 'member', 'viewer']) }).strict()
export const changeRoleSchema = z.object({ role: roleSchema }).strict()
export const updateTeamSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a workspace name.').max(80, 'Use at most 80 characters.').optional(),
    memberEnvelopeAccess: z.enum(['edit_all', 'view_all', 'own']).optional(),
  })
  .strict()
  .refine((v) => v.name !== undefined || v.memberEnvelopeAccess !== undefined, { message: 'Nothing to update.' })
/** 32-byte base64url tokens are 43 chars; never accept unbounded input. */
export const tokenBodySchema = z.object({ token: z.string().min(16, 'This link is not valid.').max(128, 'This link is not valid.') }).strict()
export const emptySchema = z.object({}).strict()
export const auditQuerySchema = z.object({
  afterSeq: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
})
