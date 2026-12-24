import { z } from 'zod'
import { checkMarkPng } from '../png'
import { isValidTimeZone, MAX_EXPIRY_DAYS, MIN_EXPIRY_DAYS, RECIPIENT_COLOR_COUNT } from '../envelope'
import type {
  ChangePasswordRequest, CreateWorkspaceRequest, LoginRequest, PasswordResetConfirm, PasswordResetRequest,
  SignupRequest, UpdateMeRequest, VerifyEmailRequest,
} from './auth'
import type { AuditEventType, VerifyRequest } from './audit'
import type { SealCheckRequest } from './seal'
import type { EnvelopeStatus, FieldKind, MarkMethod, RecipientRole } from './common'
import type { AssignPlanRequest, CreateApiKeyRequest, UpdateBrandingRequest } from './entitlements'
import type {
  CorrectRecipientRequest, CreateEnvelopeRequest, EnvelopeListView, FieldInput, ListEnvelopesQuery,
  PutFieldsRequest, PutRecipientsRequest, RecipientInput, SendEnvelopeRequest, UpdateDocumentRequest,
  UpdateEnvelopeRequest, VoidEnvelopeRequest,
} from './envelopes'
import type { AccessCodeRequest, AdoptedMark, ConsentRequest, DeclineRequest, SubmitSigningRequest } from './signer'
import type { PlanId } from '../plans'
import type {
  CreateEnvelopeFromTemplateRequest, CreateTemplateRequest, PutTemplateFieldsRequest, PutTemplateRolesRequest,
  TemplateFieldInput, TemplateRoleAssignment, TemplateRoleInput, UpdateTemplateRequest,
} from './templates'
import { REMINDER_LIMITS, type PutReminderSettingsRequest } from './reminders'
import { WEBHOOK_EVENT_TYPES, WEBHOOK_LIMITS, type CreateWebhookRequest, type UpdateWebhookRequest } from './webhooks'
import type { PlaceLegalHoldRequest, ReleaseLegalHoldRequest, UpdateRetentionPolicyRequest } from './retention'
import type { DeleteAccountRequest } from './privacy'

// Request zod schemas (docs/ARCHITECTURE.md §10, §11, §14): one per request type, `satisfies z.ZodType<T>`.
// Used by the server for validation (422 validation_failed) and by web forms for the same messages.
// Unknown keys are stripped. Strings that are names/titles are trimmed.

// ---- limits (binding, §10/§14) ----
export const LIMITS = {
  nameMax: 120,
  emailMax: 254,
  passwordMin: 10,
  passwordMax: 256,
  titleMax: 200,
  subjectMax: 200,
  messageMax: 2000,
  reasonMax: 500,
  filenameMax: 200,
  accessCodeMin: 4,
  accessCodeMax: 32,
  textValueMax: 1000,
  fieldsMax: 500,
  recipientsMax: 200,
  labelMax: 200,
  routingOrderMax: 1000,
  fontSizeMin: 4,
  fontSizeMax: 72,
  pageMax: 10_000,
  coordinateMax: 100_000,
  apiKeyNameMax: 100,
  idMax: 64,
} as const

// ---- building blocks ----
const PLAN_IDS = ['community', 'free', 'pro', 'team', 'enterprise'] as const satisfies readonly PlanId[]
export const RECIPIENT_ROLES = ['signer', 'cc'] as const satisfies readonly RecipientRole[]
export const FIELD_KINDS = ['signature', 'initials', 'name', 'email', 'date_signed', 'text', 'checkbox'] as const satisfies readonly FieldKind[]
export const MARK_METHODS = ['draw', 'type', 'upload'] as const satisfies readonly MarkMethod[]
export const ENVELOPE_LIST_VIEWS = ['action_required', 'waiting', 'completed', 'drafts', 'closed', 'all'] as const satisfies readonly EnvelopeListView[]
export const AUDIT_EVENT_TYPES = [
  'envelope.created', 'envelope.sent', 'recipient.invited', 'recipient.email_failed', 'recipient.viewed',
  'recipient.consented', 'recipient.access_code_passed', 'recipient.access_code_failed', 'recipient.signed',
  'recipient.declined', 'recipient.reminded', 'recipient.corrected', 'envelope.completed',
  'envelope.voided', 'envelope.expired', 'document.downloaded',
  'recipient.embedded_session',
  'recipient.sms_sent', 'recipient.sms_verified', 'recipient.sms_failed',
  'envelope.files_purged', 'envelope.legal_hold_placed', 'envelope.legal_hold_released',
  'document.integrity_failed',
  'envelope.completion_failed',
  'user.deleted',
] as const satisfies readonly AuditEventType[]
export const ENVELOPE_STATUS_VALUES = ['draft', 'sent', 'completed', 'declined', 'voided', 'expired'] as const satisfies readonly EnvelopeStatus[]

export const idSchema = z.string().trim().min(1, 'Missing id.').max(LIMITS.idMax, 'Id is too long.')

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(LIMITS.emailMax, 'Email is too long.')
  .pipe(z.email('Enter a valid email address.'))

export const personNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(LIMITS.nameMax, `Name must be at most ${LIMITS.nameMax} characters.`)

export const passwordSchema = z
  .string()
  .min(LIMITS.passwordMin, `Use at least ${LIMITS.passwordMin} characters.`)
  .max(LIMITS.passwordMax, `Use at most ${LIMITS.passwordMax} characters.`)

/** Opaque one-time tokens from emailed links (43-char base64url; a little slack, never unbounded). */
const linkTokenSchema = z.string().trim().min(16, 'This link is not valid.').max(128, 'This link is not valid.')

const titleSchema = z.string().trim().min(1, 'Enter a title.').max(LIMITS.titleMax, `Title must be at most ${LIMITS.titleMax} characters.`)
const subjectSchema = z.string().trim().max(LIMITS.subjectMax, `Subject must be at most ${LIMITS.subjectMax} characters.`).nullable()
const messageSchema = z.string().trim().max(LIMITS.messageMax, `Message must be at most ${LIMITS.messageMax} characters.`).nullable()
const expiryDaysSchema = z
  .number()
  .int('Expiry must be a whole number of days.')
  .min(MIN_EXPIRY_DAYS, `Expiry must be ${MIN_EXPIRY_DAYS} to ${MAX_EXPIRY_DAYS} days.`)
  .max(MAX_EXPIRY_DAYS, `Expiry must be ${MIN_EXPIRY_DAYS} to ${MAX_EXPIRY_DAYS} days.`)
const reasonSchema = z.string().trim().min(1, 'Enter a reason.').max(LIMITS.reasonMax, `Reason must be at most ${LIMITS.reasonMax} characters.`)
const accessCodeSchema = z
  .string()
  .trim()
  .min(LIMITS.accessCodeMin, `Access codes are ${LIMITS.accessCodeMin} to ${LIMITS.accessCodeMax} characters.`)
  .max(LIMITS.accessCodeMax, `Access codes are ${LIMITS.accessCodeMin} to ${LIMITS.accessCodeMax} characters.`)

const coordinate = z.number().finite('Must be a finite number.').min(0, 'Must not be negative.').max(LIMITS.coordinateMax, 'Too large.')
const size = z.number().finite('Must be a finite number.').positive('Must be greater than 0.').max(LIMITS.coordinateMax, 'Too large.')

const noDuplicateIds = (items: { id?: string }[]) => {
  const ids = items.flatMap((i) => (i.id ? [i.id] : []))
  return new Set(ids).size === ids.length
}

// ---- auth / workspaces ----
const notEmailPassword = (d: { email: string; password: string }) => d.password.trim().toLowerCase() !== d.email

export const signupRequestSchema = z
  .object({ name: personNameSchema, email: emailSchema, password: passwordSchema })
  .refine(notEmailPassword, { path: ['password'], message: 'Your password cannot be your email address.' }) satisfies z.ZodType<SignupRequest>

export const loginRequestSchema = z.object({
  email: emailSchema,
  // No policy on login: only bound the size so scrypt is never fed megabytes.
  password: z.string().min(1, 'Enter your password.').max(LIMITS.passwordMax * 4, 'Password is too long.'),
}) satisfies z.ZodType<LoginRequest>

export const passwordResetRequestSchema = z.object({ email: emailSchema }) satisfies z.ZodType<PasswordResetRequest>
export const passwordResetConfirmSchema = z.object({ token: linkTokenSchema, password: passwordSchema }) satisfies z.ZodType<PasswordResetConfirm>
export const verifyEmailRequestSchema = z.object({ token: linkTokenSchema }) satisfies z.ZodType<VerifyEmailRequest>
export const updateMeRequestSchema = z.object({ name: personNameSchema.optional() }) satisfies z.ZodType<UpdateMeRequest>
export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.').max(LIMITS.passwordMax * 4, 'Password is too long.'),
  newPassword: passwordSchema,
}) satisfies z.ZodType<ChangePasswordRequest>
export const createWorkspaceRequestSchema = z.object({ name: personNameSchema }) satisfies z.ZodType<CreateWorkspaceRequest>

// ---- envelopes ----
export const createEnvelopeRequestSchema = z.object({
  title: titleSchema,
  subject: subjectSchema.optional(),
  message: messageSchema.optional(),
  expiryDays: expiryDaysSchema.optional(),
}) satisfies z.ZodType<CreateEnvelopeRequest>

export const updateEnvelopeRequestSchema = z.object({
  title: titleSchema.optional(),
  subject: subjectSchema.optional(),
  message: messageSchema.optional(),
  expiryDays: expiryDaysSchema.optional(),
}) satisfies z.ZodType<UpdateEnvelopeRequest>

export const updateDocumentRequestSchema = z.object({
  filename: z.string().trim().min(1, 'Enter a file name.').max(LIMITS.filenameMax, `File name must be at most ${LIMITS.filenameMax} characters.`).optional(),
  position: z.number().int('Position must be a whole number.').min(0, 'Position must not be negative.').max(1000).optional(),
}) satisfies z.ZodType<UpdateDocumentRequest>

export const recipientInputSchema = z.object({
  id: idSchema.optional(),
  name: personNameSchema,
  email: emailSchema,
  role: z.enum(RECIPIENT_ROLES, 'Role must be signer or cc.'),
  routingOrder: z.number().int('Routing order must be a whole number.').min(1, 'Routing order starts at 1.').max(LIMITS.routingOrderMax),
  colorIndex: z.number().int().min(0).max(RECIPIENT_COLOR_COUNT - 1).optional(),
  accessCode: accessCodeSchema.nullable().optional(),
}) satisfies z.ZodType<RecipientInput>

/**
 * Full replace of the recipient list. An empty list is accepted (a draft may lose its last recipient);
 * sending then fails with send_blocked/no_signers. The plan's signers_per_envelope is checked by the server.
 */
export const putRecipientsRequestSchema = z.object({
  recipients: z
    .array(recipientInputSchema)
    .max(LIMITS.recipientsMax, `At most ${LIMITS.recipientsMax} recipients.`)
    .refine(noDuplicateIds, 'Each recipient id may appear only once.'),
}) satisfies z.ZodType<PutRecipientsRequest>

export const fieldInputSchema = z.object({
  id: idSchema.optional(),
  recipientId: idSchema,
  documentId: idSchema,
  kind: z.enum(FIELD_KINDS, 'Unknown field type.'),
  page: z.number().int('Page must be a whole number.').min(0, 'Pages start at 0.').max(LIMITS.pageMax),
  x: coordinate,
  y: coordinate,
  w: size,
  h: size,
  required: z.boolean().optional(),
  label: z.string().trim().max(LIMITS.labelMax, `Label must be at most ${LIMITS.labelMax} characters.`).nullable().optional(),
  fontSize: z.number().finite().min(LIMITS.fontSizeMin).max(LIMITS.fontSizeMax).nullable().optional(),
}) satisfies z.ZodType<FieldInput>

export const putFieldsRequestSchema = z.object({
  fields: z
    .array(fieldInputSchema)
    .max(LIMITS.fieldsMax, `At most ${LIMITS.fieldsMax} fields per envelope.`)
    .refine(noDuplicateIds, 'Each field id may appear only once.'),
}) satisfies z.ZodType<PutFieldsRequest>

export const sendEnvelopeRequestSchema = z.object({
  subject: subjectSchema.optional(),
  message: messageSchema.optional(),
}) satisfies z.ZodType<SendEnvelopeRequest>

export const voidEnvelopeRequestSchema = z.object({ reason: reasonSchema }) satisfies z.ZodType<VoidEnvelopeRequest>

export const correctRecipientRequestSchema = z
  .object({
    name: personNameSchema.optional(),
    email: emailSchema.optional(),
    accessCode: accessCodeSchema.nullable().optional(),
  })
  .refine((d) => d.name !== undefined || d.email !== undefined || d.accessCode !== undefined, 'Nothing to change.') satisfies z.ZodType<CorrectRecipientRequest>

/** Query strings arrive as strings: limit is coerced; empty values are treated as absent. */
const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v)
export const listEnvelopesQuerySchema = z.object({
  view: z.preprocess(emptyToUndefined, z.enum(ENVELOPE_LIST_VIEWS, 'Unknown view.').optional()),
  q: z.preprocess(emptyToUndefined, z.string().trim().max(200, 'Search is too long.').optional()),
  cursor: z.preprocess(emptyToUndefined, z.string().max(500, 'Invalid cursor.').optional()),
  limit: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).optional()),
  sentAfter: z.preprocess(
    emptyToUndefined,
    z.union([z.iso.datetime({ offset: true }), z.iso.date()], 'Enter a date like 2026-12-01 or 2026-12-01T00:00:00Z.').optional(),
  ),
  sender: z.preprocess(
    emptyToUndefined,
    z.union([z.enum(['me', 'others']), z.string().regex(/^usr_[0-9a-z]{1,40}$/)], 'Sender must be me, others or a user id.').optional(),
  ),
}) satisfies z.ZodType<ListEnvelopesQuery>

// ---- signer ----
export const accessCodeRequestSchema = z.object({
  // Verification accepts any short string: never reveal the policy to a guesser.
  code: z.string().trim().min(1, 'Enter the access code.').max(64, 'Enter the access code.'),
}) satisfies z.ZodType<AccessCodeRequest>

export const consentRequestSchema = z.object({
  agreed: z.literal(true, 'You must agree to continue.'),
  disclosureVersion: z.string().trim().min(1).max(64),
}) satisfies z.ZodType<ConsentRequest>

export const adoptedMarkSchema = z.object({
  method: z.enum(MARK_METHODS, 'Unknown signature method.'),
  imagePng: z.string().superRefine((value, ctx) => {
    const problem = checkMarkPng(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  }),
}) satisfies z.ZodType<AdoptedMark>

export const submitSigningRequestSchema = z.object({
  values: z
    .array(z.object({ fieldId: idSchema, value: z.string().max(LIMITS.textValueMax, `Text must be at most ${LIMITS.textValueMax} characters.`) }))
    .max(LIMITS.fieldsMax)
    .refine((vs) => new Set(vs.map((v) => v.fieldId)).size === vs.length, 'Each field may be filled in only once.'),
  signature: adoptedMarkSchema.optional(),
  initials: adoptedMarkSchema.optional(),
  timeZone: z.string().max(64).refine(isValidTimeZone, 'Unknown time zone.').optional(),
}) satisfies z.ZodType<SubmitSigningRequest>

export const declineRequestSchema = z.object({ reason: reasonSchema }) satisfies z.ZodType<DeclineRequest>

// ---- audit / verify ----
export const verifyRequestSchema = z.object({
  sha256: z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/, 'Expected a SHA-256 hash (64 hex characters).'),
}) satisfies z.ZodType<VerifyRequest>

// 64 KB of CMS is at most 87,384 base64 characters (pdf/signature.ts SEAL_CMS_MAX_BYTES).
export const sealCheckRequestSchema = z.object({
  cms: z.string().min(4).max(87_384).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Expected base64.'),
  digest: z.string().regex(/^[0-9a-f]{64}$/, 'Expected a SHA-256 hash (64 lowercase hex characters).'),
  coversWholeFile: z.boolean(),
}) satisfies z.ZodType<SealCheckRequest>

// ---- entitlements / api keys / branding ----
export const assignPlanRequestSchema = z.object({
  plan: z.enum(PLAN_IDS, 'Unknown plan.'),
  seats: z.number().int().min(1).max(100_000).optional(),
}) satisfies z.ZodType<AssignPlanRequest>

export const createApiKeyRequestSchema = z.object({
  name: z.string().trim().min(1, 'Name the key.').max(LIMITS.apiKeyNameMax, `Name must be at most ${LIMITS.apiKeyNameMax} characters.`),
}) satisfies z.ZodType<CreateApiKeyRequest>

export const updateBrandingRequestSchema = z.object({
  accentColor: z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Use a colour like #2456e6.').nullable(),
}) satisfies z.ZodType<UpdateBrandingRequest>

// ---- automatic reminders (task #24; types in ./reminders.ts) ----
const reminderDaysSchema = (what: string) =>
  z
    .number()
    .int(`${what} must be a whole number of days.`)
    .min(REMINDER_LIMITS.daysMin, `${what} must be ${REMINDER_LIMITS.daysMin} to ${REMINDER_LIMITS.daysMax} days.`)
    .max(REMINDER_LIMITS.daysMax, `${what} must be ${REMINDER_LIMITS.daysMin} to ${REMINDER_LIMITS.daysMax} days.`)

export const putReminderSettingsRequestSchema = z.object({
  enabled: z.boolean('Choose whether reminders are on.'),
  firstAfterDays: reminderDaysSchema('First reminder'),
  repeatEveryDays: reminderDaysSchema('Repeat interval').nullable(),
  maxReminders: z
    .number()
    .int('Number of reminders must be a whole number.')
    .min(REMINDER_LIMITS.maxRemindersMin, `Send ${REMINDER_LIMITS.maxRemindersMin} to ${REMINDER_LIMITS.maxRemindersMax} reminders.`)
    .max(REMINDER_LIMITS.maxRemindersMax, `Send ${REMINDER_LIMITS.maxRemindersMin} to ${REMINDER_LIMITS.maxRemindersMax} reminders.`),
}) satisfies z.ZodType<PutReminderSettingsRequest>

// ---- templates (task #23, §10.10) ----
export const createTemplateRequestSchema = z.object({
  title: titleSchema,
  subject: subjectSchema.optional(),
  message: messageSchema.optional(),
  expiryDays: expiryDaysSchema.nullable().optional(),
  fromEnvelopeId: idSchema.optional(),
}) satisfies z.ZodType<CreateTemplateRequest>

export const updateTemplateRequestSchema = z.object({
  title: titleSchema.optional(),
  subject: subjectSchema.optional(),
  message: messageSchema.optional(),
  expiryDays: expiryDaysSchema.nullable().optional(),
}) satisfies z.ZodType<UpdateTemplateRequest>

export const templateRoleInputSchema = z.object({
  id: idSchema.optional(),
  name: z.string().trim().min(1, 'Name the role, for example Client.').max(LIMITS.nameMax, `Role names are at most ${LIMITS.nameMax} characters.`),
  role: z.enum(RECIPIENT_ROLES, 'Role must be signer or cc.'),
  routingOrder: z.number().int('Routing order must be a whole number.').min(1, 'Routing order starts at 1.').max(LIMITS.routingOrderMax),
  colorIndex: z.number().int().min(0).max(RECIPIENT_COLOR_COUNT - 1).optional(),
}) satisfies z.ZodType<TemplateRoleInput>

export const putTemplateRolesRequestSchema = z.object({
  roles: z
    .array(templateRoleInputSchema)
    .max(LIMITS.recipientsMax, `At most ${LIMITS.recipientsMax} roles.`)
    .refine(noDuplicateIds, 'Each role id may appear only once.')
    .superRefine((roles, ctx) => {
      const seen = new Set<string>()
      for (const [i, r] of roles.entries()) {
        const key = r.name.toLowerCase()
        if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [i, 'name'], message: 'Each role needs a different name.' })
        seen.add(key)
      }
    }),
}) satisfies z.ZodType<PutTemplateRolesRequest>

export const templateFieldInputSchema = fieldInputSchema
  .omit({ recipientId: true })
  .extend({ roleId: idSchema }) satisfies z.ZodType<TemplateFieldInput>

export const putTemplateFieldsRequestSchema = z.object({
  fields: z
    .array(templateFieldInputSchema)
    .max(LIMITS.fieldsMax, `At most ${LIMITS.fieldsMax} fields per template.`)
    .refine(noDuplicateIds, 'Each field id may appear only once.'),
}) satisfies z.ZodType<PutTemplateFieldsRequest>

export const templateRoleAssignmentSchema = z.object({
  roleId: idSchema,
  name: personNameSchema,
  email: emailSchema,
  accessCode: accessCodeSchema.nullable().optional(),
}) satisfies z.ZodType<TemplateRoleAssignment>

export const createEnvelopeFromTemplateRequestSchema = z.object({
  recipients: z
    .array(templateRoleAssignmentSchema)
    .max(LIMITS.recipientsMax, `At most ${LIMITS.recipientsMax} recipients.`)
    .superRefine((rs, ctx) => {
      const roles = new Set<string>()
      const emails = new Set<string>()
      for (const [i, r] of rs.entries()) {
        if (roles.has(r.roleId)) ctx.addIssue({ code: 'custom', path: [i, 'roleId'], message: 'Each role can be assigned only once.' })
        if (emails.has(r.email)) ctx.addIssue({ code: 'custom', path: [i, 'email'], message: 'Each person can fill only one role.' })
        roles.add(r.roleId)
        emails.add(r.email)
      }
    }),
  title: titleSchema.optional(),
  subject: subjectSchema.optional(),
  message: messageSchema.optional(),
  expiryDays: expiryDaysSchema.optional(),
  send: z.boolean().optional(),
}) satisfies z.ZodType<CreateEnvelopeFromTemplateRequest>

// ---- webhooks (task #105) ----
const webhookUrlSchema = z
  .string()
  .trim()
  .min(1, 'Enter the endpoint URL.')
  .max(WEBHOOK_LIMITS.urlMax, 'The URL is too long.')
  // http(s), a host, no credentials (no '@' before the path). The server re-parses with WHATWG URL rules.
  .regex(/^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i, 'Enter a valid http(s) URL without credentials.')
const webhookDescriptionSchema = z.string().trim().max(WEBHOOK_LIMITS.descriptionMax, 'The description is too long.').nullable()
const webhookEventsSchema = z
  .array(z.enum(WEBHOOK_EVENT_TYPES, 'Unknown event type.'))
  .min(1, 'Choose at least one event.')
  .transform((events) => [...new Set(events)])

export const createWebhookRequestSchema = z.object({
  url: webhookUrlSchema,
  description: webhookDescriptionSchema.optional(),
  events: webhookEventsSchema,
  enabled: z.boolean().optional(),
}) satisfies z.ZodType<CreateWebhookRequest>

export const updateWebhookRequestSchema = z.object({
  url: webhookUrlSchema.optional(),
  description: webhookDescriptionSchema.optional(),
  events: webhookEventsSchema.optional(),
  enabled: z.boolean().optional(),
}) satisfies z.ZodType<UpdateWebhookRequest>

// ---- retention (task #100) ----
export const RETENTION_LIMITS = { minDays: 1, maxDays: 36_500, reasonMax: 500 } as const

export const updateRetentionPolicyRequestSchema = z
  .object({
    mode: z.enum(['plan', 'days', 'forever'], 'Choose how long to keep documents.'),
    days: z.coerce
      .number('Enter a number of days.')
      .int('Enter a whole number of days.')
      .min(RETENTION_LIMITS.minDays, `Keep documents at least ${RETENTION_LIMITS.minDays} day.`)
      .max(RETENTION_LIMITS.maxDays, `Keep documents at most ${RETENTION_LIMITS.maxDays} days.`)
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'days' && v.days === undefined) ctx.addIssue({ code: 'custom', path: ['days'], message: 'Enter a number of days.' })
  })
  .transform((v) => (v.mode === 'days' ? v : { mode: v.mode })) satisfies z.ZodType<UpdateRetentionPolicyRequest>

export const placeLegalHoldRequestSchema = z.object({
  reason: z.string().trim().min(1, 'Enter the reason for the hold, such as a matter or case number.').max(RETENTION_LIMITS.reasonMax, 'The reason is too long.'),
}) satisfies z.ZodType<PlaceLegalHoldRequest>

export const releaseLegalHoldRequestSchema = z.object({
  reason: z.string().trim().max(RETENTION_LIMITS.reasonMax, 'The reason is too long.').optional(),
}) satisfies z.ZodType<ReleaseLegalHoldRequest>

export const runRetentionRequestSchema = z.object({ dryRun: z.boolean().optional() })

export const webhookDeliveriesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
  status: z.enum(['pending', 'succeeded', 'failed'], 'Unknown status.').optional(),
})

// ---- privacy rights (task #113) ----
/** DELETE /api/account. The typed email is compared with the account's (case-insensitive) on the server. */
export const deleteAccountRequestSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, 'Type your email address to confirm.').max(LIMITS.emailMax, 'Email is too long.'),
  password: z.string().min(1, 'Enter your password.').max(LIMITS.passwordMax * 4, 'Password is too long.'),
}) satisfies z.ZodType<DeleteAccountRequest>
