import type { EnvelopeRetention, LegalHold, PurgedFile, RetentionRunReport, WorkspaceRetention } from '@quillsign/core'
import { runRetentionRequestSchema } from '@quillsign/core/api/schemas'
import { z } from 'zod'
import type { ApiFragment, OperationSpec } from '../types'

// Community retention API (mounted at /api). Policies and legal holds are commercial (/api/ee/retention).

const retentionOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/retention', tag: 'Retention', auth: 'user',
    summary: 'Get workspace retention settings',
    description: 'How long the files of finished envelopes (completed, declined, voided, expired) are kept in the active workspace.',
    responses: { 200: { json: 'WorkspaceRetention', description: 'The effective settings.' } },
  },
  {
    method: 'get', path: '/api/envelopes/:id/retention', tag: 'Retention', auth: 'user',
    summary: 'Get an envelope\'s retention state',
    description: 'When the files will be purged, whether a legal hold applies and, after a purge, the hashes of the purged files. The envelope record and audit trail remain after a purge.',
    responses: { 200: { json: 'EnvelopeRetention', description: 'Retention state of the envelope.' } },
  },
  {
    method: 'post', path: '/api/retention/run', tag: 'Retention', auth: 'session',
    summary: 'Run the retention job now',
    description: 'Instance administrators only, with a browser session (API keys get 403). Runs across all workspaces: warns senders of upcoming purges and purges files that are due. With dryRun true nothing is changed or sent. The job also runs on its own schedule.',
    body: { json: 'RunRetentionRequest' },
    responses: { 200: { json: 'RetentionRunReport', description: 'What was (or would be) warned, purged and skipped.' } },
  },
]

// ---- schemas ----
const id = z.string().meta({ description: 'Opaque id.' })
const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
const source = z.enum(['plan', 'policy']).meta({ description: 'Where the retention window comes from.' })
const actor = z.object({ id: id.nullable(), label: z.string() })

export const WorkspaceRetentionSchema = z.object({
  workspaceId: id,
  retentionDays: z.number().int().nullable().meta({ description: 'Days a finished envelope\'s files are kept; null = until deleted.' }),
  source,
  planRetentionDays: z.number().int().nullable().meta({ description: 'The plan\'s limit; null = unlimited.' }),
  warningDays: z.number().int().meta({ description: 'The sender is emailed this many days before a purge; 0 = no warning.' }),
  canSetPolicy: z.boolean(),
  canPlaceLegalHold: z.boolean(),
}) satisfies z.ZodType<WorkspaceRetention>

const PurgedFileSchema = z.object({
  kind: z.enum(['original', 'completed', 'certificate', 'signature']),
  sha256: z.string().meta({ description: 'SHA-256, 64 lowercase hex characters.' }),
  sizeBytes: z.number().int(),
  documentId: id.nullable(),
  filename: z.string().nullable(),
}) satisfies z.ZodType<PurgedFile>

export const LegalHoldSchema = z.object({
  id,
  envelopeId: id,
  reason: z.string(),
  placedAt: dateTime,
  placedBy: actor,
  releasedAt: dateTime.nullable(),
  releasedBy: actor.nullable(),
  releaseReason: z.string().nullable(),
}) satisfies z.ZodType<LegalHold>

const EnvelopeRetentionSchema = z.object({
  envelopeId: id,
  state: z.enum(['not_finished', 'retained', 'scheduled', 'held', 'purged']).meta({
    description: 'not_finished: draft or sent; retained: kept indefinitely; scheduled: purge at purgeAfter; held: under legal hold; purged: files deleted.',
  }),
  retentionDays: z.number().int().nullable(),
  source,
  purgeAfter: dateTime.nullable(),
  warnedAt: dateTime.nullable(),
  purgedAt: dateTime.nullable(),
  purgedFiles: z.array(PurgedFileSchema),
  legalHold: LegalHoldSchema.nullable(),
}) satisfies z.ZodType<EnvelopeRetention>

const RetentionRunReportSchema = z.object({
  dryRun: z.boolean(),
  ranAt: dateTime,
  warned: z.array(z.object({ envelopeId: id, workspaceId: id, purgeAfter: dateTime })),
  purged: z.array(z.object({ envelopeId: id, workspaceId: id })),
  held: z.array(id).meta({ description: 'Due for purge but skipped because of a legal hold.' }),
  blobRetries: z.number().int().meta({ description: 'Earlier purges whose stored files were deleted on retry.' }),
  errors: z.array(z.object({ envelopeId: id, message: z.string() })),
  orgAuditTrimmed: z
    .array(z.object({ workspaceId: id, events: z.number().int(), throughSeq: z.number().int(), trimmedBefore: dateTime }))
    .optional()
    .meta({ description: 'Commercial edition: organization audit log events removed by their retention window, per workspace.' }),
}) satisfies z.ZodType<RetentionRunReport>

export const retentionFragment: ApiFragment = {
  operations: retentionOperations,
  requestSchemas: { RunRetentionRequest: runRetentionRequestSchema },
  responseSchemas: {
    WorkspaceRetention: WorkspaceRetentionSchema,
    PurgedFile: PurgedFileSchema,
    LegalHold: LegalHoldSchema,
    EnvelopeRetention: EnvelopeRetentionSchema,
    RetentionRunReport: RetentionRunReportSchema,
  },
}
