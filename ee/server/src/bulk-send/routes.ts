import type { BulkSend, BulkSendList, BulkSendRowsPage, BulkSendValidation } from '@quillsign/core'
import { LIMITS } from '@quillsign/core/api/schemas'
import {
  AppError,
  bulkImportAdmission,
  createRouter,
  envelopeAccessFor,
  notFound,
  parseWith,
  requestMeta,
  requireAuth,
  requireFeature,
  requireWorkspaceRole,
  type AppEnv,
  type AuthContext,
  type Deps,
} from '@quillsign/server/plugin-api'
import { and, asc, desc, eq, gt, lt, or } from 'drizzle-orm'
import type { Context } from 'hono'
import { z } from 'zod'
import { BULK_SEND_MAX_CSV_BYTES } from './analyze'
import { bulkSendRows, bulkSends, type BulkSendRecord } from './schema'
import { toBulkSend, toRow, toSummaries } from './serialize'
import { analyzeUpload, cancelBulkSend, createBulkSend, getBulkSend, resumeBulkSend, type CreateInput } from './service'

// Bulk send API (task #60), mounted at /api/ee/bulk-sends. Types: packages/core/src/api/bulk-send.ts.
//   POST /validate          check a CSV against a template (200 BulkSendValidation; nothing is stored)   bulk_send
//   POST /                  create a batch (201 BulkSend; 422 validation_failed, 402 quota_exceeded,     bulk_send, member+
//                           429 rate_limited + Retry-After when too many imports are in progress)
//   GET  /                  batches of the active workspace, newest first (?cursor, ?limit)
//   GET  /:id               one batch with progress and its event log
//   GET  /:id/rows          rows with status, envelope id and error (?status, ?cursor, ?limit)
//   POST /:id/cancel        stop: pending rows are cancelled; sent envelopes stay out    creator or owner/admin
//   POST /:id/resume        restart a paused batch (quota or plan pause)                 bulk_send, creator or owner/admin
// Reads and cancel stay available without the entitlement, so a downgraded workspace can still see and stop batches.

/** Retry-After for an import refused because the import bounds are full (task #246). */
export const BULK_IMPORT_RETRY_AFTER_SECONDS = 5

const csvText = z.string().max(BULK_SEND_MAX_CSV_BYTES, 'The CSV file can be at most 2 MB.')
const nullableText = (max: number) => z.string().trim().max(max, `At most ${max} characters.`).nullable().optional()
export const uploadSchema = z.object({
  templateId: z.string().trim().min(1, 'Choose a template.').max(LIMITS.idMax),
  csv: csvText,
  filename: z.string().trim().max(LIMITS.filenameMax).nullable().optional(),
  title: z.string().trim().max(LIMITS.titleMax, `Title must be at most ${LIMITS.titleMax} characters.`).optional(),
  subject: nullableText(LIMITS.subjectMax),
  message: nullableText(LIMITS.messageMax),
})

export const listQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})
export const rowsQuery = listQuery.extend({
  status: z.enum(['pending', 'processing', 'sent', 'failed', 'cancelled']).optional(),
})

/** Read an upload from multipart/form-data (`file` + fields) or JSON ({ csv, ... }). */
async function readUpload(c: Context<AppEnv>): Promise<CreateInput> {
  const type = (c.req.header('content-type') ?? '').toLowerCase()
  let raw: Record<string, unknown>
  if (type.startsWith('multipart/form-data')) {
    const form = await c.req.parseBody()
    const file = form.file
    if (!(file instanceof File)) throw new AppError('validation_failed', 'Choose a CSV file.', [{ path: 'file', message: 'Choose a CSV file.' }])
    if (file.size > BULK_SEND_MAX_CSV_BYTES) throw new AppError('payload_too_large', 'The CSV file can be at most 2 MB.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    let csv: string
    try {
      csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new AppError('validation_failed', 'Save the file as CSV UTF-8 and upload it again.', [{ path: 'file', message: 'The file is not UTF-8 text.' }])
    }
    const str = (k: string) => (typeof form[k] === 'string' ? (form[k] as string) : undefined)
    raw = {
      templateId: str('templateId') ?? '',
      csv,
      filename: file.name || null,
      ...(str('title') !== undefined ? { title: str('title') } : {}),
      ...(str('subject') !== undefined ? { subject: str('subject') || null } : {}),
      ...(str('message') !== undefined ? { message: str('message') || null } : {}),
    }
  } else if (type.startsWith('application/json')) {
    try {
      raw = (await c.req.json()) as Record<string, unknown>
    } catch {
      throw new AppError('bad_request', 'The request body is not valid JSON.')
    }
  } else {
    throw new AppError('unsupported_media_type', 'Upload the CSV as multipart/form-data (file) or JSON ({ templateId, csv }).')
  }
  const input = parseWith(uploadSchema, raw)
  return {
    templateId: input.templateId,
    csv: input.csv,
    filename: input.filename ?? null,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.subject !== undefined ? { subject: input.subject } : {}),
    ...(input.message !== undefined ? { message: input.message } : {}),
  }
}

/**
 * A batch of a workspace the caller belongs to and may see under the workspace's envelope sharing policy
 * (envelopeAccessFor, the rule of the envelope list): a member limited to their own envelopes sees only batches
 * they started. 404 otherwise, never 403 for ids the caller may not see.
 */
async function loadBatchFor(c: Context<AppEnv>, deps: Deps, need: 'read' | 'write'): Promise<{ batch: BulkSendRecord; auth: AuthContext }> {
  const batch = await getBulkSend(deps, c.req.param('id') ?? '')
  if (!batch) throw notFound('Bulk send not found.')
  let found: { batch: BulkSendRecord; auth: AuthContext }
  try {
    const { auth, role } = await requireWorkspaceRole(c, batch.workspaceId, need)
    // The caller's role in the batch's workspace (which need not be the active one).
    found = { batch, auth: { ...auth, workspaceId: batch.workspaceId, role } }
  } catch (err) {
    if (err instanceof AppError && err.code === 'not_found') throw notFound('Bulk send not found.')
    throw err
  }
  if (batch.createdBy !== found.auth.userId) {
    const access = await envelopeAccessFor(deps, { workspaceId: batch.workspaceId, userId: found.auth.userId, role: found.auth.role })
    if (!access.seeAll) throw notFound('Bulk send not found.')
  }
  return found
}

/** Opaque cursors: "<createdAtMs>.<id>" for batches, the row number for rows. */
function decodeBatchCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null
  const m = /^(\d{1,15})\.([a-z0-9_]{1,64})$/.exec(cursor)
  if (!m) throw new AppError('bad_request', 'Invalid cursor.')
  return { at: new Date(Number(m[1])), id: m[2]! }
}

export function bulkSendRoutes(deps: Deps) {
  const r = createRouter()

  r.post('/validate', requireFeature('bulk_send'), async (c) => {
    const auth = requireAuth(c)
    const input = await readUpload(c)
    const { validation } = await analyzeUpload(deps, auth, input)
    return c.json<BulkSendValidation>(validation)
  })

  r.post('/', requireFeature('bulk_send'), async (c) => {
    const auth = requireAuth(c)
    // Admit the import before the CSV is read or parsed (task #246): parsed imports waiting for hash slots are
    // bounded across the process and per workspace, so one workspace cannot fill the queue. Busy: 429, retry later.
    const release = bulkImportAdmission.tryAcquire(auth.workspaceId)
    if (!release) {
      throw new AppError('rate_limited', 'Other bulk sends are being prepared. Please try again in a moment.', undefined, { 'Retry-After': String(BULK_IMPORT_RETRY_AFTER_SECONDS) })
    }
    try {
      const input = await readUpload(c)
      const id = await createBulkSend(deps, auth, requestMeta(c), input)
      return c.json<BulkSend>(await toBulkSend(deps, (await getBulkSend(deps, id))!), 201)
    } finally {
      release()
    }
  })

  r.get('/', async (c) => {
    const auth = requireAuth(c)
    const q = parseWith(listQuery, c.req.query())
    const limit = q.limit ?? 20
    const cur = decodeBatchCursor(q.cursor)
    // Team envelope sharing (ee): members may be limited to the batches they started, like envelopes.
    const access = await envelopeAccessFor(deps, { workspaceId: auth.workspaceId, userId: auth.userId, role: auth.role })
    const rows = await deps.db
      .select()
      .from(bulkSends)
      .where(
        and(
          eq(bulkSends.workspaceId, auth.workspaceId),
          access.seeAll ? undefined : eq(bulkSends.createdBy, auth.userId),
          cur ? or(lt(bulkSends.createdAt, cur.at), and(eq(bulkSends.createdAt, cur.at), lt(bulkSends.id, cur.id))) : undefined,
        ),
      )
      .orderBy(desc(bulkSends.createdAt), desc(bulkSends.id))
      .limit(limit + 1)
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return c.json<BulkSendList>({
      items: await toSummaries(deps, page),
      nextCursor: rows.length > limit && last ? `${last.createdAt.getTime()}.${last.id}` : null,
    })
  })

  r.get('/:id', async (c) => {
    const { batch } = await loadBatchFor(c, deps, 'read')
    c.header('Cache-Control', 'private, no-store')
    return c.json<BulkSend>(await toBulkSend(deps, batch))
  })

  r.get('/:id/rows', async (c) => {
    const { batch } = await loadBatchFor(c, deps, 'read')
    const q = parseWith(rowsQuery, c.req.query())
    const limit = q.limit ?? 50
    let after = 0
    if (q.cursor !== undefined) {
      if (!/^\d{1,6}$/.test(q.cursor)) throw new AppError('bad_request', 'Invalid cursor.')
      after = Number(q.cursor)
    }
    const rows = await deps.db
      .select()
      .from(bulkSendRows)
      .where(and(eq(bulkSendRows.bulkSendId, batch.id), gt(bulkSendRows.rowNumber, after), q.status ? eq(bulkSendRows.status, q.status) : undefined))
      .orderBy(asc(bulkSendRows.rowNumber))
      .limit(limit + 1)
    const page = rows.slice(0, limit)
    c.header('Cache-Control', 'private, no-store')
    return c.json<BulkSendRowsPage>({
      rows: page.map(toRow),
      nextCursor: rows.length > limit ? String(page[page.length - 1]!.rowNumber) : null,
    })
  })

  r.post('/:id/cancel', async (c) => {
    const { batch, auth } = await loadBatchFor(c, deps, 'write')
    await cancelBulkSend(deps, auth, requestMeta(c), batch)
    return c.json<BulkSend>(await toBulkSend(deps, (await getBulkSend(deps, batch.id))!))
  })

  r.post('/:id/resume', requireFeature('bulk_send'), async (c) => {
    const { batch, auth } = await loadBatchFor(c, deps, 'write')
    await resumeBulkSend(deps, auth, requestMeta(c), batch)
    return c.json<BulkSend>(await toBulkSend(deps, (await getBulkSend(deps, batch.id))!))
  })

  return r
}
