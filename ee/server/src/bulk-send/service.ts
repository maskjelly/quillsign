import {
  lowestPlanWith,
  newId,
  PLANS,
  type BulkSendEventType,
  type BulkSendRowError,
  type BulkSendValidation,
  type SendProblem,
  type ValidationIssue,
} from '@quillsign/core'
import {
  AppError,
  entitlementsFor,
  getTemplateRow,
  hashPasswordBulk,
  loadTemplateAggregate,
  notFound,
  orgActorFor,
  recordOrgEvent,
  runInTx,
  sendBlocked,
  senderSendProblems,
  sha256HexSync,
  type AuthContext,
  type Deps,
  type RequestMeta,
  type TemplateRow,
  type Tx,
  type WorkspaceEntitlements,
} from '@quillsign/server/plugin-api'
import { and, count, desc, eq, inArray, like } from 'drizzle-orm'
import { analyzeCsv, BULK_SEND_MAX_ERRORS, type BulkTemplate, type CsvAnalysis } from './analyze'
import { bulkSendEvents, bulkSendRows, bulkSends, type BulkSendRecord, type BulkSendRowData, type ParsedRowData } from './schema'

// Bulk send service (task #60): validate an upload, create a batch, cancel, resume. Rows are turned into
// envelopes by the background job in job.ts.

/** Batches that still hold rows waiting to become envelopes. */
export const ACTIVE_STATUSES = ['queued', 'processing', 'paused'] as const

export interface Actor {
  type: 'user' | 'api_key' | 'system'
  id: string | null
  label: string
}

export function actorOf(auth: Pick<AuthContext, 'userId' | 'name' | 'email' | 'apiKeyId'>): Actor {
  return auth.apiKeyId
    ? { type: 'api_key', id: auth.apiKeyId, label: `${auth.name} <${auth.email}> (API key)` }
    : { type: 'user', id: auth.userId, label: `${auth.name} <${auth.email}>` }
}
export const SYSTEM: Actor = { type: 'system', id: null, label: 'Quillsign' }

export async function recordBulkEvent(
  deps: Pick<Deps, 'clock'>,
  db: Deps['db'] | Tx,
  input: { bulkSendId: string; type: BulkSendEventType; actor: Actor; meta?: RequestMeta; data?: Record<string, unknown> },
): Promise<void> {
  const [last] = await db
    .select({ seq: bulkSendEvents.seq })
    .from(bulkSendEvents)
    .where(eq(bulkSendEvents.bulkSendId, input.bulkSendId))
    .orderBy(desc(bulkSendEvents.seq))
    .limit(1)
  await db.insert(bulkSendEvents).values({
    id: newId('bke'),
    bulkSendId: input.bulkSendId,
    seq: (last?.seq ?? 0) + 1,
    type: input.type,
    actorType: input.actor.type,
    actorId: input.actor.id,
    actorLabel: input.actor.label,
    ip: input.meta?.ip ?? null,
    userAgent: input.meta?.userAgent ?? null,
    data: input.data ?? {},
    createdAt: deps.clock(),
  })
}

// ---- templates ----

/** Personal templates are visible only to their creator inside the template's workspace; anything else is 404. */
export async function loadTemplateFor(deps: Deps, workspaceId: string, userId: string, templateId: string): Promise<TemplateRow> {
  const tpl = await getTemplateRow(deps.db, templateId).catch((err: unknown) => {
    if (err instanceof AppError && err.code === 'not_found') return null
    throw err
  })
  if (!tpl || tpl.workspaceId !== workspaceId || tpl.createdBy !== userId) throw notFound('Template not found.')
  return tpl
}

export async function toBulkTemplate(deps: Deps, tpl: TemplateRow): Promise<BulkTemplate> {
  const agg = await loadTemplateAggregate(deps.db, tpl)
  return {
    id: tpl.id,
    title: tpl.title,
    subject: tpl.subject,
    message: tpl.message,
    roles: agg.roles.map((r) => ({ id: r.id, name: r.name, role: r.role })),
    fields: agg.fields.map((f) => ({ id: f.id, roleId: f.roleId, kind: f.kind, label: f.label })),
  }
}

// ---- quota ----

/** Rows still waiting in this workspace's active batches: they will consume envelopes_per_month when sent. */
export async function reservedRows(deps: Deps, workspaceId: string): Promise<number> {
  const [row] = await deps.db
    .select({ n: count() })
    .from(bulkSendRows)
    .innerJoin(bulkSends, eq(bulkSends.id, bulkSendRows.bulkSendId))
    .where(
      and(
        eq(bulkSends.workspaceId, workspaceId),
        inArray(bulkSends.status, [...ACTIVE_STATUSES]),
        inArray(bulkSendRows.status, ['pending', 'processing']),
      ),
    )
  return row?.n ?? 0
}

export interface QuotaView {
  limit: number | null
  used: number
  remaining: number | null
}

/** Envelopes this month: sent so far plus rows already reserved by active batches. */
export async function quotaFor(deps: Deps, ent: WorkspaceEntitlements): Promise<QuotaView> {
  const limit = ent.limit('envelopes_per_month')
  const used = (await ent.usage('envelopes_per_month')) + (await reservedRows(deps, ent.workspaceId))
  return { limit, used, remaining: limit === null ? null : Math.max(0, limit - used) }
}

function quotaError(ent: WorkspaceEntitlements, q: QuotaView, requested: number): AppError {
  const plan = PLANS[ent.plan].name
  return new AppError(
    'quota_exceeded',
    `This batch needs ${requested} envelopes but only ${q.remaining} are left this month on the ${plan} plan (other batches included). Remove rows or upgrade.`,
    { key: 'envelopes_per_month', limit: q.limit, used: q.used, requested },
  )
}

function signersError(ent: WorkspaceEntitlements, limit: number, signers: number): AppError {
  return new AppError('quota_exceeded', `The ${PLANS[ent.plan].name} plan allows up to ${limit} signers per envelope; this template has ${signers}.`, {
    key: 'signers_per_envelope',
    limit,
    used: 0,
    requested: signers,
  })
}

// ---- validate + create ----

export interface UploadInput {
  templateId: string
  csv: string
  filename: string | null
}

export interface Analyzed {
  tpl: TemplateRow
  template: BulkTemplate
  analysis: CsvAnalysis
  validation: BulkSendValidation
  ent: WorkspaceEntitlements
  /** Why the caller may not send at all (cloud: unverified email); the job would fail every row the same way. */
  senderProblems: SendProblem[]
}

export async function analyzeUpload(deps: Deps, auth: AuthContext, input: UploadInput): Promise<Analyzed> {
  const tpl = await loadTemplateFor(deps, auth.workspaceId, auth.userId, input.templateId)
  const template = await toBulkTemplate(deps, tpl)
  const analysis = analyzeCsv(template, input.csv)
  const ent = await entitlementsFor(deps, auth.workspaceId)
  const quota = await quotaFor(deps, ent)
  const senderProblems = await senderSendProblems(deps, auth.userId)
  const errors: BulkSendRowError[] = [...analysis.errors]
  const signerLimit = ent.limit('signers_per_envelope')
  const signers = template.roles.filter((r) => r.role === 'signer').length
  if (signerLimit !== null && signers > signerLimit) {
    errors.unshift({ row: null, column: null, message: signersError(ent, signerLimit, signers).message })
  }
  if (quota.remaining !== null && analysis.rows.length > quota.remaining) {
    errors.unshift({ row: null, column: null, message: quotaError(ent, quota, analysis.rows.length).message })
  }
  if (senderProblems.length) errors.unshift({ row: null, column: null, message: sendBlocked(senderProblems).message })
  return {
    tpl,
    template,
    analysis,
    ent,
    senderProblems,
    validation: {
      templateId: tpl.id,
      rowCount: analysis.rowCount,
      validRowCount: analysis.rows.length,
      columns: analysis.columns,
      errors: errors.slice(0, BULK_SEND_MAX_ERRORS),
      errorCount: errors.length,
      warnings: analysis.warnings,
      preview: analysis.preview,
      quota,
    },
  }
}

function issuesOf(errors: BulkSendRowError[]): ValidationIssue[] {
  return errors.slice(0, BULK_SEND_MAX_ERRORS).map((e) => ({
    path: e.row === null ? 'csv' : e.column ? `csv.${e.row}.${e.column}` : `csv.${e.row}`,
    message: e.row === null ? e.message : `Row ${e.row}${e.column ? `, ${e.column}` : ''}: ${e.message}`,
  }))
}

export interface CreateInput extends UploadInput {
  title?: string
  subject?: string | null
  message?: string | null
}

const INSERT_CHUNK = 100

/** Stored form of a parsed row: plaintext access codes become verifiers (task #218). */
export async function sealRowData(data: ParsedRowData): Promise<BulkSendRowData> {
  return {
    title: data.title,
    prefill: data.prefill,
    recipients: await sealRecipients(data.recipients),
  }
}

/** One hash at a time per import, through the process-wide bulk limiter (task #232): imports never starve login. */
async function sealRecipients(recipients: ParsedRowData['recipients']): Promise<BulkSendRowData['recipients']> {
  const out: BulkSendRowData['recipients'] = []
  for (const { accessCode, ...r } of recipients) out.push({ ...r, accessCodeHash: accessCode ? await hashPasswordBulk(accessCode) : null })
  return out
}

export async function createBulkSend(deps: Deps, auth: AuthContext, meta: RequestMeta, input: CreateInput): Promise<string> {
  if (auth.role === 'viewer') throw new AppError('forbidden', 'Viewers cannot send envelopes.')
  const { tpl, template, analysis, ent, validation, senderProblems } = await analyzeUpload(deps, auth, input)

  // Who may send first (422 send_blocked, same as a single envelope), then plan limits (402), then content
  // problems (422): neither of the first two is fixed in the file.
  if (senderProblems.length) throw sendBlocked(senderProblems)
  const signerLimit = ent.limit('signers_per_envelope')
  const signers = template.roles.filter((r) => r.role === 'signer').length
  if (signerLimit !== null && signers > signerLimit) throw signersError(ent, signerLimit, signers)
  if (analysis.errors.length) {
    throw new AppError('validation_failed', `The file has ${analysis.errors.length} problem${analysis.errors.length === 1 ? '' : 's'}. Fix them and upload it again.`, issuesOf(analysis.errors))
  }
  if (validation.quota.remaining !== null && analysis.rows.length > validation.quota.remaining) throw quotaError(ent, validation.quota, analysis.rows.length)

  const now = deps.clock()
  const id = newId('bks')
  const title = input.title?.trim() || `${tpl.title} (${analysis.rows.length} recipient${analysis.rows.length === 1 ? '' : 's'})`
  // Hash access codes before the transaction (scrypt is slow); plaintext codes are never stored. Rows are
  // sealed one after another: the shared bulk limiter bounds hashing across all concurrent imports (task #232).
  const sealed: { row: number; data: BulkSendRowData }[] = []
  for (const r of analysis.rows) sealed.push({ row: r.row, data: await sealRowData(r.data) })
  await runInTx(deps.db, async (tx) => {
    await tx.insert(bulkSends).values({
      id,
      workspaceId: auth.workspaceId,
      createdBy: auth.userId,
      title,
      templateId: tpl.id,
      templateTitle: tpl.title,
      subject: input.subject !== undefined ? input.subject : null,
      message: input.message !== undefined ? input.message : null,
      status: 'queued',
      csvFilename: input.filename,
      csvSha256: sha256HexSync(input.csv),
      total: analysis.rows.length,
      createdAt: now,
      updatedAt: now,
    })
    for (let i = 0; i < analysis.rows.length; i += INSERT_CHUNK) {
      await tx.insert(bulkSendRows).values(
        sealed.slice(i, i + INSERT_CHUNK).map((r) => ({ id: newId('bkr'), bulkSendId: id, rowNumber: r.row, status: 'pending' as const, data: r.data })),
      )
    }
    await recordBulkEvent(deps, tx, {
      bulkSendId: id,
      type: 'bulk_send.created',
      actor: actorOf(auth),
      meta,
      data: { templateId: tpl.id, templateTitle: tpl.title, rows: analysis.rows.length, csvSha256: sha256HexSync(input.csv), filename: input.filename },
    })
  })
  await recordOrgEvent(deps, {
    workspaceId: auth.workspaceId,
    type: 'bulk_send.created',
    actor: orgActorFor(auth),
    target: { type: 'bulk_send', id, label: title },
    data: { templateId: tpl.id, rows: analysis.rows.length },
    ip: meta.ip,
    userAgent: meta.userAgent,
  })
  return id
}

// ---- cancel / resume ----

export async function getBulkSend(deps: Deps, id: string): Promise<BulkSendRecord | null> {
  if (!id || id.length > 64) return null
  const [row] = await deps.db.select().from(bulkSends).where(eq(bulkSends.id, id)).limit(1)
  return row ?? null
}

/** Only the creator or a workspace owner/admin may stop or restart someone's batch. */
export function assertCanManage(auth: AuthContext, batch: BulkSendRecord): void {
  if (batch.createdBy === auth.userId && auth.role !== 'viewer') return
  if (auth.role === 'owner' || auth.role === 'admin') return
  throw new AppError('forbidden', 'Only the person who started this bulk send or a workspace admin can change it.')
}

/** Stop a batch: rows not yet sent are cancelled. Envelopes already sent stay out for signature. */
export async function cancelBulkSend(deps: Deps, auth: AuthContext, meta: RequestMeta, batch: BulkSendRecord): Promise<void> {
  assertCanManage(auth, batch)
  const now = deps.clock()
  const cancelledRows = await runInTx(deps.db, async (tx) => {
    const updated = await tx
      .update(bulkSends)
      .set({ status: 'cancelled', pausedReason: null, finishedAt: now, updatedAt: now })
      .where(and(eq(bulkSends.id, batch.id), inArray(bulkSends.status, [...ACTIVE_STATUSES])))
      .returning({ id: bulkSends.id })
    if (updated.length === 0) throw new AppError('invalid_state', 'This bulk send has already finished.')
    const rows = await tx
      .update(bulkSendRows)
      .set({ status: 'cancelled', processedAt: now })
      .where(and(eq(bulkSendRows.bulkSendId, batch.id), eq(bulkSendRows.status, 'pending')))
      .returning({ id: bulkSendRows.id })
    await recordBulkEvent(deps, tx, { bulkSendId: batch.id, type: 'bulk_send.cancelled', actor: actorOf(auth), meta, data: { cancelledRows: rows.length } })
    return rows.length
  })
  await recordOrgEvent(deps, {
    workspaceId: batch.workspaceId,
    type: 'bulk_send.cancelled',
    actor: orgActorFor(auth),
    target: { type: 'bulk_send', id: batch.id, label: batch.title },
    data: { cancelledRows },
    ip: meta.ip,
    userAgent: meta.userAgent,
  })
}

/** Restart a paused batch after an upgrade or the monthly reset. Re-checks the plan right away. */
export async function resumeBulkSend(deps: Deps, auth: AuthContext, meta: RequestMeta, batch: BulkSendRecord): Promise<void> {
  assertCanManage(auth, batch)
  if (batch.status !== 'paused') throw new AppError('invalid_state', 'Only a paused bulk send can be resumed.')
  const ent = await entitlementsFor(deps, batch.workspaceId)
  if (!ent.has('bulk_send')) {
    throw new AppError('feature_locked', 'Bulk send is not included in your current plan.', { feature: 'bulk_send', plan: ent.plan, requiredPlan: lowestPlanWith('bulk_send') })
  }
  // Envelopes go out as the batch creator, so their sending rights decide (not the admin who resumes).
  const senderProblems = await senderSendProblems(deps, batch.createdBy)
  if (senderProblems.length) {
    const err = sendBlocked(senderProblems)
    if (batch.createdBy === auth.userId) throw err
    throw new AppError('send_blocked', 'The person who started this bulk send must verify their email address before it can resume.', err.details)
  }
  const limit = ent.limit('envelopes_per_month')
  if (limit !== null) {
    const used = await ent.usage('envelopes_per_month')
    if (used >= limit) {
      throw new AppError('quota_exceeded', `You have sent ${limit} envelopes this month, the ${PLANS[ent.plan].name} plan limit. Upgrade or wait until next month to resume.`, {
        key: 'envelopes_per_month',
        limit,
        used,
      })
    }
  }
  const now = deps.clock()
  await runInTx(deps.db, async (tx) => {
    const updated = await tx
      .update(bulkSends)
      .set({ status: 'processing', pausedReason: null, updatedAt: now })
      .where(and(eq(bulkSends.id, batch.id), eq(bulkSends.status, 'paused')))
      .returning({ id: bulkSends.id })
    if (updated.length === 0) throw new AppError('invalid_state', 'Only a paused bulk send can be resumed.')
    await recordBulkEvent(deps, tx, { bulkSendId: batch.id, type: 'bulk_send.resumed', actor: actorOf(auth), meta })
  })
}

// ---- one-time migration (task #218) ----

// Databases whose legacy access-code migration has not succeeded (task #231). Keyed by the db handle: the job
// registry is process-wide while test apps (and their databases) come and go.
const held = new WeakSet<object>()

/** Hold (or release) bulk send for this database: routes answer 503 and the job sends nothing while held. */
export function holdBulkSend(deps: Pick<Deps, 'db'>, hold: boolean): void {
  if (hold) held.add(deps.db)
  else held.delete(deps.db)
}

export function isBulkSendHeld(deps: Pick<Deps, 'db'>): boolean {
  return held.has(deps.db)
}

/**
 * Rows stored before #218 hold plaintext access codes in `data`. Rows still waiting to be sent get the code
 * hashed (the worker needs a verifier); finished rows lose it entirely. Idempotent: only rows whose JSON still
 * has an `"accessCode":` key are touched. Returns the number of rows rewritten.
 */
export async function migrateBulkSendAccessCodes(deps: Pick<Deps, 'db'>): Promise<number> {
  const rows = await deps.db
    .select({ id: bulkSendRows.id, status: bulkSendRows.status, data: bulkSendRows.data })
    .from(bulkSendRows)
    .where(like(bulkSendRows.data, '%"accessCode":%'))
  let n = 0
  for (const row of rows) {
    const keep = row.status === 'pending' || row.status === 'processing'
    const recipients: BulkSendRowData['recipients'] = []
    for (const { accessCode, accessCodeHash, ...r } of row.data.recipients) {
      recipients.push({ ...r, accessCodeHash: keep ? (accessCodeHash ?? (accessCode ? await hashPasswordBulk(accessCode) : null)) : null })
    }
    await deps.db.update(bulkSendRows).set({ data: { ...row.data, recipients } }).where(eq(bulkSendRows.id, row.id))
    n += 1
  }
  return n
}
