import { z } from 'zod'

// Request schemas for /api/auth and /api/workspaces (docs/ARCHITECTURE.md §8, §10.2, §10.3).
// They mirror the request types in @quillsign/core/api/auth. If core's api/schemas.ts (#35) grows
// equivalents, switch the imports there; the rules below are the binding policy.

export const PASSWORD_MIN = 10
export const PASSWORD_MAX = 256

/** How every stored email is normalised (emailSchema below does the same); compare addresses with it. */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase()

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long.')
  .pipe(z.email('Enter a valid email address.'))

export const nameSchema = z.string().trim().min(1, 'Enter your name.').max(120, 'Name must be at most 120 characters.')

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`)

/** 32-byte base64url tokens are 43 chars; accept a little slack but never unbounded input. */
const tokenSchema = z.string().min(16, 'This link is not valid.').max(128, 'This link is not valid.')

const notEmail = (d: { email: string; password: string }) => d.password.trim().toLowerCase() !== d.email

/** Self-host first-administrator setup token (task #94): ADMIN_BOOTSTRAP_TOKEN or the one logged at boot. */
const setupTokenSchema = z.string().trim().min(1, 'Enter the setup token.').max(256, 'This setup token is not valid.')

export const signupSchema = z
  .object({ name: nameSchema, email: emailSchema, password: passwordSchema, adminBootstrapToken: setupTokenSchema.optional() })
  .refine(notEmail, { path: ['password'], message: 'Your password cannot be your email address.' })

export const loginSchema = z.object({
  email: emailSchema,
  // No policy on login: only bound the size so scrypt is never fed megabytes.
  password: z.string().min(1, 'Enter your password.').max(PASSWORD_MAX * 4, 'Password is too long.'),
})

export const passwordResetRequestSchema = z.object({ email: emailSchema })
export const passwordResetConfirmSchema = z.object({ token: tokenSchema, password: passwordSchema })
export const verifyEmailSchema = z.object({ token: tokenSchema })
export const updateMeSchema = z.object({ name: nameSchema.optional() })
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(PASSWORD_MAX * 4),
  newPassword: passwordSchema,
})
export const adminBootstrapSchema = z.object({ token: setupTokenSchema })
export const emptySchema = z.object({}).loose()

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Enter a workspace name.').max(80, 'Workspace names can be at most 80 characters.'),
})
