import type {
  BulkSend, BulkSendColumnMap, BulkSendList, BulkSendRow, BulkSendRowPreview, BulkSendRowsPage, BulkSendSummary, BulkSendValidation,
} from '@quillsign/core'
import type { ApiFragment } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { BULK_SEND_MAX_ERRORS, BULK_SEND_MAX_ROWS } from '../bulk-send/analyze'
import { listQuery, rowsQuery, uploadSchema } from '../bulk-send/routes'

// API description of the ee bulk-send routes (decision platform:openapi).

const CSV_FORMAT = `The CSV is UTF-8, comma separated, with a header row and at most ${BULK_SEND_MAX_ROWS} data rows (2 MB). Each template role needs
"<Role> name" and "<Role> email" columns ("name" and "email" work for a single-role template). Optional columns:
"<Role> access code", "field: <label>" (prefills text and checkbox fields) and "title".`

const UPLOAD = `Send JSON with the CSV text in \`csv\`, or multipart/form-data with the CSV as the \`file\` part and the other properties as form fields.`

export const bulkSendFragment: ApiFragment = {
  operations: [
    {
      method: 'post', path: '/api/ee/bulk-sends/validate', tag: 'Bulk send', auth: 'user', feature: 'bulk_send',
      summary: 'Validate a CSV against a template',
      description: `Dry run: nothing is stored or sent. Row problems, quota shortfalls and a sender who may not send (cloud: unverified email) are listed in \`errors\` with status 200. The template must be one you created in the active workspace.\n\n${UPLOAD}\n\n${CSV_FORMAT}`,
      body: { json: 'BulkSendUploadRequest' },
      responses: { 200: { json: 'BulkSendValidation', description: 'The check result.' } },
      errors: ['not_found', 'payload_too_large'],
    },
    {
      method: 'post', path: '/api/ee/bulk-sends', tag: 'Bulk send', auth: 'user', feature: 'bulk_send',
      summary: 'Start a bulk send',
      description: `Creates one envelope per CSV row from a template and sends them in the background; poll the batch for progress. Any invalid row rejects the whole file (422, one detail per problem). The batch must fit in the remaining monthly envelope quota. Viewers cannot send. A sender who may not send at all gets 422 send_blocked with the same SendProblem details as a single envelope send (cloud: email_not_verified).\n\n${UPLOAD}\n\n${CSV_FORMAT}`,
      body: { json: 'BulkSendUploadRequest' },
      responses: { 201: { json: 'BulkSend', description: 'The queued batch.' } },
      errors: ['forbidden', 'not_found', 'payload_too_large', 'send_blocked', 'quota_exceeded'],
    },
    {
      method: 'get', path: '/api/ee/bulk-sends', tag: 'Bulk send', auth: 'user',
      summary: 'List bulk sends',
      description: 'Batches of the active workspace, newest first (default 20 per page). Readable without the entitlement.',
      query: 'BulkSendListQuery',
      responses: { 200: { json: 'BulkSendList', description: 'A page of batches.' } },
      errors: ['bad_request'],
    },
    {
      method: 'get', path: '/api/ee/bulk-sends/:id', tag: 'Bulk send', auth: 'user',
      summary: 'Get a bulk send',
      description: 'Status, progress counts and event log. Readable without the entitlement.',
      responses: { 200: { json: 'BulkSend', description: 'The batch.' } },
    },
    {
      method: 'get', path: '/api/ee/bulk-sends/:id/rows', tag: 'Bulk send', auth: 'user',
      summary: 'List rows of a bulk send',
      description: 'In CSV order (default 50 per page), optionally filtered by status. Each row has its envelope id once created, or its error.',
      query: 'BulkSendRowsQuery',
      responses: { 200: { json: 'BulkSendRowsPage', description: 'A page of rows.' } },
      errors: ['bad_request'],
    },
    {
      method: 'post', path: '/api/ee/bulk-sends/:id/cancel', tag: 'Bulk send', auth: 'user',
      summary: 'Cancel a bulk send',
      description: 'Cancels rows not yet sent; envelopes already sent stay out for signature. Creator or workspace owner/admin. Allowed without the entitlement.',
      body: 'none',
      responses: { 200: { json: 'BulkSend', description: 'The cancelled batch.' } },
      errors: ['forbidden', 'invalid_state'],
    },
    {
      method: 'post', path: '/api/ee/bulk-sends/:id/resume', tag: 'Bulk send', auth: 'user', feature: 'bulk_send',
      summary: 'Resume a paused bulk send',
      description: 'For batches paused by the monthly quota, the plan, or because the batch creator could no longer send (see pausedReason). Creator or workspace owner/admin. 422 send_blocked while the batch creator still may not send (cloud: email_not_verified).',
      body: 'none',
      responses: { 200: { json: 'BulkSend', description: 'The resumed batch.' } },
      errors: ['forbidden', 'invalid_state', 'send_blocked', 'quota_exceeded'],
    },
  ],
  requestSchemas: {
    BulkSendUploadRequest: uploadSchema,
    BulkSendListQuery: listQuery,
    BulkSendRowsQuery: rowsQuery,
  },
  responseSchemas: responseSchemas(),
}

function responseSchemas() {
  const id = z.string().meta({ description: 'Opaque id.' })
  const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
  const count = z.number().int()
  const recipients = z.array(z.object({ roleName: z.string(), name: z.string(), email: z.string() }))

  const columns = z.object({
    roles: z.array(z.object({ roleId: id, roleName: z.string(), name: z.string(), email: z.string(), accessCode: z.string().nullable() })),
    fields: z.array(z.object({ label: z.string(), column: z.string(), fieldCount: count })),
    title: z.string().nullable(),
    ignored: z.array(z.string()).meta({ description: 'Headers that match nothing.' }),
  }) satisfies z.ZodType<BulkSendColumnMap>

  const preview = z.object({ row: count, title: z.string(), recipients }) satisfies z.ZodType<BulkSendRowPreview>

  const validation = z.object({
    templateId: id,
    rowCount: count,
    validRowCount: count,
    columns: columns.nullable().meta({ description: 'How headers map to the template; null when they could not be read.' }),
    errors: z.array(z.object({
      row: count.nullable().meta({ description: '1-based data row; null = the whole file.' }),
      column: z.string().nullable(),
      message: z.string(),
    })).meta({ description: `At most ${BULK_SEND_MAX_ERRORS}; errorCount is the total.` }),
    errorCount: count,
    warnings: z.array(z.string()),
    preview: z.array(preview).meta({ description: 'The first rows as they would be sent.' }),
    quota: z.object({ limit: count.nullable(), used: count, remaining: count.nullable() })
      .meta({ description: 'Envelopes this month, including rows reserved by active batches. null = unlimited.' }),
  }) satisfies z.ZodType<BulkSendValidation>

  const summaryShape = {
    id,
    title: z.string(),
    templateId: id,
    templateTitle: z.string(),
    status: z.enum(['queued', 'processing', 'paused', 'completed', 'cancelled', 'failed']),
    pausedReason: z.enum(['quota_exceeded', 'feature_locked', 'send_blocked']).nullable(),
    failureReason: z.string().nullable(),
    progress: z.object({ total: count, pending: count, sent: count, failed: count, cancelled: count }),
    createdBy: z.object({ id, name: z.string() }),
    createdAt: dateTime,
    startedAt: dateTime.nullable(),
    finishedAt: dateTime.nullable(),
  }
  const summary = z.object(summaryShape) satisfies z.ZodType<BulkSendSummary>

  const batch = z.object({
    ...summaryShape,
    subject: z.string().nullable(),
    message: z.string().nullable(),
    csv: z.object({ filename: z.string().nullable(), sha256: z.string(), rows: count }),
    events: z.array(z.object({
      id,
      type: z.enum([
        'bulk_send.created', 'bulk_send.started', 'bulk_send.paused', 'bulk_send.resumed',
        'bulk_send.cancelled', 'bulk_send.completed', 'bulk_send.failed',
      ]),
      actor: z.object({ type: z.enum(['user', 'recipient', 'system', 'api_key']), id: id.nullable(), label: z.string() }),
      ip: z.string().nullable(),
      userAgent: z.string().nullable(),
      data: z.record(z.string(), z.unknown()),
      createdAt: dateTime,
    })),
  }) satisfies z.ZodType<BulkSend>

  const row = z.object({
    id,
    row: count.meta({ description: '1-based CSV data row.' }),
    status: z.enum(['pending', 'processing', 'sent', 'failed', 'cancelled']),
    title: z.string(),
    recipients,
    envelopeId: id.nullable().meta({ description: 'Set once the envelope exists (some failed rows keep a draft).' }),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
    processedAt: dateTime.nullable(),
  }) satisfies z.ZodType<BulkSendRow>

  return {
    BulkSendValidation: validation,
    BulkSend: batch,
    BulkSendList: z.object({ items: z.array(summary), nextCursor: z.string().nullable() }) satisfies z.ZodType<BulkSendList>,
    BulkSendRowsPage: z.object({ rows: z.array(row), nextCursor: z.string().nullable() }) satisfies z.ZodType<BulkSendRowsPage>,
  }
}
