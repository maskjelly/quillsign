import type {
  ApiError, ApiKey, ErrorCode, SmsVerificationView, AuditEvent, AuditTrail, AuthSession, Branding, CreateApiKeyResponse, Disclosure, DocumentInfo,
  Entitlements, Envelope, EnvelopeSummary, Field, HealthResponse, PageInfo, Paginated, PlanDef, PlansResponse,
  Recipient, RecipientReminderState, ReminderSchedule, ReminderSettings, SendProblem, SignerField, SignerView,
  SignLinkResponse, SubmitSigningResponse, Template, TemplateField, TemplateRole, TemplateSummary, User, UserRef,
  VerifyResult, VerifySummary, WorkspaceSummary,
} from '@quillsign/core'
import { FEATURE_KEYS, LIMIT_KEYS } from '@quillsign/core/plans'
import {
  AUDIT_EVENT_TYPES, ENVELOPE_STATUS_VALUES, FIELD_KINDS, RECIPIENT_ROLES,
} from '@quillsign/core/api/schemas'
import { ERROR_STATUS, type ValidationIssue } from '@quillsign/core/errors'
import { z } from 'zod'

// Response bodies, written as zod schemas that must satisfy the binding TypeScript contract types
// (@quillsign/core, docs/ARCHITECTURE.md §11): `satisfies z.ZodType<T>` fails typecheck when a documented
// shape loses a field or changes a type. Only used to generate documentation and in contract tests.

const id = z.string().meta({ description: 'Opaque id.' })
const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
const sha256 = z.string().regex(/^[0-9a-f]{64}$/).meta({ description: 'SHA-256, 64 lowercase hex characters.' })
/** Every ErrorCode, from the binding status map (a new code shows up in the docs automatically). */
const ERROR_CODES = Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]]
const PLAN_IDS = ['community', 'free', 'pro', 'team', 'enterprise'] as const
const RECIPIENT_STATUSES = ['pending', 'sent', 'viewed', 'signed', 'declined'] as const satisfies readonly Recipient['status'][]
const WORKSPACE_ROLES = ['owner', 'admin', 'member', 'viewer'] as const satisfies readonly WorkspaceSummary['role'][]
const ACTOR_TYPES = ['user', 'recipient', 'system', 'api_key'] as const satisfies readonly AuditEvent['actor']['type'][]

// ---- common ----
const ApiErrorSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string().meta({ description: 'Human-readable, safe to show to end users.' }),
    details: z.unknown().optional().meta({
      description: 'validation_failed: ValidationIssue[]; send_blocked: SendProblem[]; feature_locked: {feature, plan, requiredPlan}; quota_exceeded: {key, limit, used}; access_code_required: {attemptsLeft}; integrity_failed: {fileId}.',
    }),
  }),
}) satisfies z.ZodType<ApiError>

const ValidationIssueSchema = z.object({ path: z.string(), message: z.string() }) satisfies z.ZodType<ValidationIssue>

const SendProblemSchema = z.discriminatedUnion('code', [
  z.object({ code: z.literal('no_documents') }),
  z.object({ code: z.literal('no_signers') }),
  z.object({ code: z.literal('signer_without_signature_field'), recipientId: id }),
  z.object({ code: z.literal('field_out_of_bounds'), fieldId: id }),
  z.object({ code: z.literal('too_many_pages'), limit: z.number().int(), pages: z.number().int() }),
  z.object({ code: z.literal('too_many_signers'), limit: z.number().int(), signers: z.number().int() }),
  z.object({ code: z.literal('email_not_verified') }),
]) satisfies z.ZodType<SendProblem>

const HealthResponseSchema = z.object({
  ok: z.literal(true),
  version: z.string(),
  mode: z.enum(['selfhost', 'cloud']),
  adminSetupRequired: z.boolean().optional().describe('Self-host only: true while the instance has no administrator yet.'),
  stuckEnvelopes: z.boolean().optional().describe('True when the last periodic check found envelopes stuck completing. Omitted until the first check has run; details on GET /api/admin/health.'),
}) satisfies z.ZodType<HealthResponse>

const PageInfoSchema = z.object({
  width: z.number(),
  height: z.number(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
}).meta({ description: 'Displayed page size at scale 1 in PDF points (after /Rotate and CropBox).' }) satisfies z.ZodType<PageInfo>

// ---- account ----
const UserSchema = z.object({
  id, email: z.string(), name: z.string(), emailVerified: z.boolean(), isInstanceAdmin: z.boolean(), createdAt: dateTime,
}) satisfies z.ZodType<User>
const UserRefSchema = z.object({ id, name: z.string(), email: z.string() }) satisfies z.ZodType<UserRef>
const WorkspaceSummarySchema = z.object({
  id, name: z.string(), kind: z.enum(['personal', 'team']), role: z.enum(WORKSPACE_ROLES),
}) satisfies z.ZodType<WorkspaceSummary>
const WorkspaceListSchema = z.object({ items: z.array(WorkspaceSummarySchema) }) satisfies z.ZodType<{ items: WorkspaceSummary[] }>
const AuthSessionSchema = z.object({
  user: UserSchema,
  workspaces: z.array(WorkspaceSummarySchema),
  activeWorkspaceId: id,
  csrfToken: z.string().meta({ description: 'Send as X-CSRF-Token on cookie-authenticated mutations.' }),
}) satisfies z.ZodType<AuthSession>

// ---- envelopes ----
const DocumentInfoSchema = z.object({
  id, filename: z.string(), position: z.number().int(), sizeBytes: z.number().int(), sha256,
  pageCount: z.number().int(), pages: z.array(PageInfoSchema), createdAt: dateTime,
}) satisfies z.ZodType<DocumentInfo>

const RecipientSchema = z.object({
  id, name: z.string(), email: z.string(), role: z.enum(RECIPIENT_ROLES), routingOrder: z.number().int(),
  status: z.enum(RECIPIENT_STATUSES),
  colorIndex: z.number().int().min(0).max(7),
  hasAccessCode: z.boolean(), accessCodeLocked: z.boolean(),
  invitedAt: dateTime.nullable(), viewedAt: dateTime.nullable(), signedAt: dateTime.nullable(),
  declinedAt: dateTime.nullable(), declineReason: z.string().nullable(),
  delivery: z.enum(['email', 'embedded']).optional().meta({ description: 'How the signer gets their link; embedded = inside your app (commercial). Absent = email.' }),
}) satisfies z.ZodType<Recipient>

const FieldSchema = z.object({
  id, recipientId: id, documentId: id, kind: z.enum(FIELD_KINDS),
  page: z.number().int().meta({ description: '0-based page index.' }),
  x: z.number(), y: z.number(), w: z.number(), h: z.number(),
  required: z.boolean(), label: z.string().nullable(), fontSize: z.number().nullable(),
  value: z.string().nullable().meta({ description: 'Filled after the recipient signed (checkbox: "true" | "false").' }),
  signatureId: id.nullable(),
}).meta({ description: 'Coordinates are display-space PDF points from the top-left of the displayed page.' }) satisfies z.ZodType<Field>

const EnvelopeSummarySchema = z.object({
  id, title: z.string(), status: z.enum(ENVELOPE_STATUS_VALUES),
  createdAt: dateTime, updatedAt: dateTime, sentAt: dateTime.nullable(), completedAt: dateTime.nullable(),
  expiresAt: dateTime.nullable(),
  sender: UserRefSchema,
  recipients: z.array(RecipientSchema.pick({ id: true, name: true, email: true, role: true, status: true, routingOrder: true, colorIndex: true })),
  actionRequired: z.boolean().meta({ description: 'The caller is a signer whose turn it is.' }),
}) satisfies z.ZodType<EnvelopeSummary>

const EnvelopeSchema = EnvelopeSummarySchema.extend({
  subject: z.string().nullable(), message: z.string().nullable(), expiryDays: z.number().int(),
  voidedAt: dateTime.nullable(), voidReason: z.string().nullable(), declinedAt: dateTime.nullable(), expiredAt: dateTime.nullable(),
  documents: z.array(DocumentInfoSchema),
  recipients: z.array(RecipientSchema),
  fields: z.array(FieldSchema),
  completedSha256: sha256.nullable(),
  signatures: z.array(z.object({
    id, recipientId: id, kind: z.enum(['signature', 'initials']), imageDataUrl: z.string().meta({ description: 'data:image/png;base64,…' }),
  })),
  completionProblem: z.object({
    reason: z.enum(['unrenderable', 'integrity', 'gave_up']).meta({
      description: 'unrenderable: a document’s form fields cannot be flattened (void and resend a flattened copy); integrity: stored files failed verification; gave_up: every automatic attempt failed.',
    }),
    message: z.string().meta({ description: 'Plain-language explanation, safe to show the sender.' }),
    documentId: id.nullable().meta({ description: 'unrenderable: the document at fault; otherwise null.' }),
    since: dateTime,
  }).nullable().optional().meta({ description: 'Set while a fully signed envelope cannot complete and retrying will not help; null otherwise.' }),
}) satisfies z.ZodType<Envelope>

const EnvelopeListSchema = z.object({
  items: z.array(EnvelopeSummarySchema),
  nextCursor: z.string().nullable().meta({ description: 'Pass as ?cursor= for the next page; null on the last page.' }),
}) satisfies z.ZodType<Paginated<EnvelopeSummary>>

const SignLinkResponseSchema = z.object({ url: z.string() }) satisfies z.ZodType<SignLinkResponse>

// ---- audit / verify ----
const AuditEventSchema = z.object({
  id, seq: z.number().int(), type: z.enum(AUDIT_EVENT_TYPES),
  actor: z.object({ type: z.enum(ACTOR_TYPES), id: id.nullable(), label: z.string() }),
  ip: z.string().nullable(), userAgent: z.string().nullable(),
  data: z.record(z.string(), z.unknown()), createdAt: dateTime,
  prevHash: sha256, hash: sha256,
}) satisfies z.ZodType<AuditEvent>

const AuditTrailSchema = z.object({
  envelopeId: id,
  events: z.array(AuditEventSchema),
  chain: z.object({
    valid: z.boolean().meta({ description: 'consistent and complete.' }),
    consistent: z.boolean().meta({ description: 'The stored events hash-chain from the first to the last (no edited, removed or reordered events).' }),
    complete: z.boolean().meta({ description: 'The history ends exactly at the independently recorded head (no lost tail).' }),
    brokenAtSeq: z.number().int().nullable().meta({ description: 'First bad (or first missing) seq; null when valid.' }),
    headHash: sha256,
    recordedHead: z.object({ seq: z.number().int(), hash: sha256 }).nullable().meta({ description: 'The recorded head; null when the envelope has no events yet.' }),
  }),
}) satisfies z.ZodType<AuditTrail>

const VerifySummarySchema = z.object({
  sentAt: dateTime.nullable().meta({ description: 'When the envelope was sent for signature.' }),
  signers: z.object({
    total: z.number().int().meta({ description: 'Recipients with the signer role (cc excluded).' }),
    signed: z.number().int().meta({ description: 'Signers who have signed.' }),
  }),
  auditEvents: z.number().int().meta({ description: 'Audit events up to and including completion (unfinished envelopes: all events so far except document downloads). Does not grow with later downloads.' }),
  chainValid: z.boolean().meta({ description: 'The audit trail hash-chains and ends at the recorded head.' }),
}).meta({ description: 'Evidence summary: counts and timestamps only (no names, emails or IPs; this endpoint is public).' }) satisfies z.ZodType<VerifySummary>

const VerifyResultSchema = z.union([
  z.object({ match: z.literal('none') }),
  z.object({
    match: z.enum(['original', 'completed', 'certificate']),
    envelopeId: id, title: z.string(), status: z.enum(ENVELOPE_STATUS_VALUES), completedAt: dateTime.nullable(),
    filesPurgedAt: dateTime.nullable().optional().meta({ description: 'Set when retention purged the stored files; the hash still verifies.' }),
    summary: VerifySummarySchema.optional(),
  }),
]) satisfies z.ZodType<VerifyResult>

// ---- entitlements / keys / branding ----
const featureMap = z.record(z.enum(FEATURE_KEYS), z.boolean())
const limitMap = z.record(z.enum(LIMIT_KEYS), z.number().nullable().meta({ description: 'null = unlimited.' }))

const EntitlementsSchema = z.object({
  plan: z.object({ id: z.enum(PLAN_IDS), name: z.string() }),
  source: z.enum(['community', 'subscription', 'license']),
  features: featureMap,
  limits: limitMap,
  usage: z.object({ envelopes_per_month: z.number().int(), templates: z.number().int() }),
  license: z.object({ licensee: z.string(), expiresAt: dateTime }).nullable(),
  warning: z.string().nullable(),
}) satisfies z.ZodType<Entitlements>

const PlanDefSchema = z.object({
  id: z.enum(PLAN_IDS), name: z.string(), priceLabel: z.string(),
  priceMonthlyUsd: z.number().nullable(),
  minSeats: z.number().int().optional(),
  fromMonthlyUsd: z.number().optional(),
  features: featureMap,
  limits: limitMap,
}) satisfies z.ZodType<PlanDef>
const PlansResponseSchema = z.object({ items: z.array(PlanDefSchema) }) satisfies z.ZodType<PlansResponse>

const ApiKeySchema = z.object({
  id, name: z.string(), prefix: z.string().meta({ description: 'First characters of the secret, for recognising a key.' }),
  createdAt: dateTime, lastUsedAt: dateTime.nullable(), createdBy: UserRefSchema,
}) satisfies z.ZodType<ApiKey>
const ApiKeyListSchema = z.object({ items: z.array(ApiKeySchema) }) satisfies z.ZodType<{ items: ApiKey[] }>
const CreateApiKeyResponseSchema = z.object({
  apiKey: ApiKeySchema,
  secret: z.string().meta({ description: 'The full key (qs_…). Shown once; store it securely.' }),
}) satisfies z.ZodType<CreateApiKeyResponse>

const BrandingSchema = z.object({
  logoUrl: z.string().nullable(),
  accentColor: z.string().nullable(),
  whiteLabel: z.boolean().optional().describe('White label (Enterprise): show the workspace instead of Quillsign.'),
  name: z.string().nullable().optional().describe('Workspace name shown instead of the Quillsign wordmark when white-labelled.'),
}) satisfies z.ZodType<Branding>

// ---- signer ----
const DisclosureSchema = z.object({ version: z.string(), title: z.string(), bodyMarkdown: z.string(), sha256 }) satisfies z.ZodType<Disclosure>

const SignerFieldSchema = FieldSchema.omit({ value: true, signatureId: true }).extend({
  mine: z.boolean(),
  recipientName: z.string(),
  prefill: z.string().nullable(),
  value: z.string().nullable(),
  imageDataUrl: z.string().nullable(),
}) satisfies z.ZodType<SignerField>

const SmsVerificationViewSchema = z.object({
  method: z.literal('sms'),
  verified: z.boolean(),
  phoneMasked: z.string(),
  codeSent: z.boolean(),
  codeExpiresAt: dateTime.nullable(),
  resendAvailableAt: dateTime.nullable(),
  sendsLeft: z.number().int(),
  attemptsLeft: z.number().int(),
  locked: z.boolean(),
}) satisfies z.ZodType<SmsVerificationView>

const SignerViewSchema = z.object({
  state: z.enum([
    'access_code_required', 'verification_required', 'consent_required', 'ready', 'not_your_turn', 'signed', 'declined',
    'envelope_completed', 'envelope_declined', 'envelope_voided', 'envelope_expired',
  ]),
  envelope: z.object({ id, title: z.string(), message: z.string().nullable(), status: z.enum(ENVELOPE_STATUS_VALUES), expiresAt: dateTime.nullable() }),
  sender: z.object({ name: z.string(), email: z.string() }),
  recipient: z.object({
    id, name: z.string(), email: z.string(), role: z.enum(RECIPIENT_ROLES), status: z.enum(RECIPIENT_STATUSES), consentedAt: dateTime.nullable(),
  }),
  documents: z.array(DocumentInfoSchema),
  fields: z.array(SignerFieldSchema),
  disclosure: DisclosureSchema,
  downloads: z.object({ completed: z.boolean(), certificate: z.boolean() }),
  filesPurgedAt: dateTime.nullable().optional().meta({ description: 'Set when document retention deleted the stored files; downloads are then false.' }),
  branding: BrandingSchema.nullable(),
  accessCodeAttemptsLeft: z.number().int().nullable(),
  verification: SmsVerificationViewSchema.nullable().optional().meta({ description: 'Extra signer verification (SMS code, commercial); absent when none is required.' }),
  embedded: z.object({
    protocol: z.literal(1),
    messageOrigins: z.array(z.string()).meta({ description: 'Origins the page posts progress messages to.' }),
  }).nullable().optional().meta({ description: 'Present when opened from an embedded signing session (commercial).' }),
}) satisfies z.ZodType<SignerView>

const SubmitSigningResponseSchema = z.object({
  recipientStatus: z.literal('signed'),
  envelopeStatus: z.enum(ENVELOPE_STATUS_VALUES),
  view: SignerViewSchema,
}) satisfies z.ZodType<SubmitSigningResponse>

// ---- reminders ----
const ReminderSettingsSchema = z.object({
  enabled: z.boolean(),
  firstAfterDays: z.number().int(),
  repeatEveryDays: z.number().int().nullable(),
  maxReminders: z.number().int(),
}) satisfies z.ZodType<ReminderSettings>
const ReminderScheduleSchema = z.object({
  settings: ReminderSettingsSchema,
  recipients: z.array(z.object({
    recipientId: id, automaticSent: z.number().int(), lastRemindedAt: dateTime.nullable(), nextReminderAt: dateTime.nullable(),
  }) satisfies z.ZodType<RecipientReminderState>),
}) satisfies z.ZodType<ReminderSchedule>

// ---- templates ----
const TemplateRoleSchema = z.object({
  id, name: z.string(), role: z.enum(RECIPIENT_ROLES), routingOrder: z.number().int(), colorIndex: z.number().int().min(0).max(7),
}) satisfies z.ZodType<TemplateRole>
const TemplateFieldSchema = FieldSchema.omit({ recipientId: true, value: true, signatureId: true }).extend({ roleId: id }) satisfies z.ZodType<TemplateField>
const TemplateSummarySchema = z.object({
  id, title: z.string(), createdAt: dateTime, updatedAt: dateTime,
  documentCount: z.number().int(), pageCount: z.number().int(), roles: z.array(TemplateRoleSchema),
}) satisfies z.ZodType<TemplateSummary>
const TemplateSchema = TemplateSummarySchema.extend({
  subject: z.string().nullable(), message: z.string().nullable(), expiryDays: z.number().int().nullable(),
  documents: z.array(DocumentInfoSchema), fields: z.array(TemplateFieldSchema),
}) satisfies z.ZodType<Template>
const TemplateListSchema = z.object({ items: z.array(TemplateSummarySchema) })

export const RESPONSE_SCHEMAS = {
  ApiError: ApiErrorSchema,
  ValidationIssue: ValidationIssueSchema,
  SendProblem: SendProblemSchema,
  HealthResponse: HealthResponseSchema,
  PageInfo: PageInfoSchema,
  User: UserSchema,
  UserRef: UserRefSchema,
  WorkspaceSummary: WorkspaceSummarySchema,
  WorkspaceList: WorkspaceListSchema,
  AuthSession: AuthSessionSchema,
  DocumentInfo: DocumentInfoSchema,
  Recipient: RecipientSchema,
  Field: FieldSchema,
  EnvelopeSummary: EnvelopeSummarySchema,
  Envelope: EnvelopeSchema,
  EnvelopeList: EnvelopeListSchema,
  SignLinkResponse: SignLinkResponseSchema,
  AuditEvent: AuditEventSchema,
  AuditTrail: AuditTrailSchema,
  VerifyResult: VerifyResultSchema,
  Entitlements: EntitlementsSchema,
  PlanDef: PlanDefSchema,
  PlansResponse: PlansResponseSchema,
  ApiKey: ApiKeySchema,
  ApiKeyList: ApiKeyListSchema,
  CreateApiKeyResponse: CreateApiKeyResponseSchema,
  Branding: BrandingSchema,
  Disclosure: DisclosureSchema,
  SignerField: SignerFieldSchema,
  SmsVerificationView: SmsVerificationViewSchema,
  SignerView: SignerViewSchema,
  SubmitSigningResponse: SubmitSigningResponseSchema,
  ReminderSettings: ReminderSettingsSchema,
  ReminderSchedule: ReminderScheduleSchema,
  TemplateRole: TemplateRoleSchema,
  TemplateField: TemplateFieldSchema,
  TemplateSummary: TemplateSummarySchema,
  Template: TemplateSchema,
  TemplateList: TemplateListSchema,
} satisfies Record<string, z.ZodType>

export type ResponseSchemaName = keyof typeof RESPONSE_SCHEMAS
