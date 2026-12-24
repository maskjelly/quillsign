import { z } from 'zod'
import { runOrphanSweepRequestSchema } from '../../ops/schemas'
import type { AdminHealth, OrphanSweepReport, StuckEnvelopeReport } from '../../ops/types'
import type { ApiFragment, OperationSpec } from '../types'

// Instance-admin operations API (task #194), mounted at /api/admin by modules/ops.

const opsOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/admin/health', tag: 'Administration', auth: 'admin',
    summary: 'Detailed instance health',
    description: 'Instance administrators only, with a browser session (API keys get 403). Envelopes stuck completing (every signer signed, still not completed after STUCK_ENVELOPE_MINUTES), checked now, with the reason for each; and the result of the last orphan blob sweep. Read-only: it never retries a completion.',
    responses: { 200: { json: 'AdminHealth', description: 'Detailed health.' } },
  },
  {
    method: 'post', path: '/api/admin/orphan-sweep', tag: 'Administration', auth: 'admin',
    summary: 'Run the orphan blob sweep now',
    description: 'Instance administrators only, with a browser session (API keys get 403). Deletes stored blobs that no file record names and that are older than ORPHAN_SWEEP_GRACE_HOURS. Never touches files referenced by any record, files of envelopes under legal hold, or blobs outside the prefixes the files table tracks. With dryRun true (the default when ORPHAN_SWEEP_DRY_RUN=1) nothing is deleted. The sweep also runs every ORPHAN_SWEEP_INTERVAL_HOURS.',
    body: { json: 'RunOrphanSweepRequest' },
    responses: { 200: { json: 'OrphanSweepReport', description: 'What was (or would be) deleted and skipped.' } },
  },
]

const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
const reason = z.enum(['retry_pending', 'in_progress', 'gave_up', 'integrity_failed']).meta({
  description: 'retry_pending: completion will retry on its own; in_progress: an attempt is running; gave_up: attempts used up; integrity_failed: stored bytes failed verification. The last two need an operator.',
})

const StuckEnvelopeReportSchema = z.object({
  checkedAt: dateTime,
  thresholdMinutes: z.number().int(),
  count: z.number().int(),
  byReason: z.object({ retry_pending: z.number().int(), in_progress: z.number().int(), gave_up: z.number().int(), integrity_failed: z.number().int() }),
  envelopes: z.array(z.object({
    envelopeId: z.string(),
    workspaceId: z.string(),
    reason,
    allSignedAt: dateTime,
    stuckMinutes: z.number().int(),
    completionAttempts: z.number().int(),
    lastError: z.string().nullable(),
  })).meta({ description: 'Up to 50, longest stuck first.' }),
  retried: z.number().int().meta({ description: 'Completion attempts this check started (always 0 here).' }),
}) satisfies z.ZodType<StuckEnvelopeReport>

const OrphanSweepReportSchema = z.object({
  dryRun: z.boolean(),
  ranAt: dateTime,
  graceHours: z.number(),
  supported: z.boolean().meta({ description: 'False when the storage driver cannot list its blobs.' }),
  scanned: z.number().int(),
  orphanCount: z.number().int(),
  orphanBytes: z.number().int(),
  orphans: z.array(z.object({ key: z.string(), sizeBytes: z.number().int(), modifiedAt: dateTime })).meta({ description: 'Up to 100.' }),
  deleted: z.number().int(),
  skipped: z.object({ young: z.number().int(), referenced: z.number().int(), legalHold: z.number().int(), unmanaged: z.number().int() }),
  aborted: z.string().nullable(),
  errors: z.array(z.object({ key: z.string(), message: z.string() })),
}) satisfies z.ZodType<OrphanSweepReport>

const AdminHealthSchema = z.object({
  ok: z.literal(true),
  version: z.string(),
  mode: z.enum(['selfhost', 'cloud']),
  stuckEnvelopes: StuckEnvelopeReportSchema,
  orphanSweep: z.object({
    intervalHours: z.number(),
    graceHours: z.number(),
    dryRun: z.boolean(),
    lastRun: OrphanSweepReportSchema.nullable().meta({ description: 'Last sweep run by this server process; null until one ran.' }),
  }),
}) satisfies z.ZodType<AdminHealth>

export const opsFragment: ApiFragment = {
  operations: opsOperations,
  requestSchemas: { RunOrphanSweepRequest: runOrphanSweepRequestSchema },
  responseSchemas: {
    StuckEnvelopeReport: StuckEnvelopeReportSchema,
    OrphanSweepReport: OrphanSweepReportSchema,
    AdminHealth: AdminHealthSchema,
  },
}
