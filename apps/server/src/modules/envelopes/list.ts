import type { EnvelopeSummary, Paginated } from '@quillsign/core'
import { and, desc, eq, exists, gte, inArray, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import { envelopeAccessFor } from '../auth/middleware'
import { users } from '../auth/schema'
import { recipientsByEnvelope, type EnvelopeRow } from './load'
import type { listEnvelopesQuerySchema } from '@quillsign/core/api/schemas'
import { actionRequiredFor, toSummary } from './serialize'
import { expireIfDue } from './service'
import { envelopes, recipients } from './schema'

// GET /api/envelopes (docs/ARCHITECTURE.md §10.4): the active workspace's envelopes, newest activity first,
// keyset-paginated with an opaque cursor over (updated_at, id).

type Query = z.output<typeof listEnvelopesQuerySchema>

function encodeCursor(updatedAt: Date, id: string): string {
  return Buffer.from(`${updatedAt.getTime()}:${id}`, 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): { updatedAt: Date; id: string } | null {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const m = /^(\d{1,15}):([a-z]{2,4}_[0-9a-z]{1,40})$/.exec(raw)
  return m ? { updatedAt: new Date(Number(m[1])), id: m[2]! } : null
}

function afterCursor(c: { updatedAt: Date; id: string }): SQL | undefined {
  return or(lt(envelopes.updatedAt, c.updatedAt), and(eq(envelopes.updatedAt, c.updatedAt), lt(envelopes.id, c.id)))
}

const CLOSED: EnvelopeRow['status'][] = ['declined', 'voided', 'expired']

/** How many overdue envelopes one list request expires up front; the rest are expired per displayed row. */
const EXPIRE_ON_READ_BATCH = 50

function isOverdue(env: EnvelopeRow, now: Date): boolean {
  return env.status === 'sent' && env.expiresAt !== null && env.expiresAt.getTime() <= now.getTime()
}

/**
 * Deadline handling for lists (code-review #73), the same as GET /:id: an overdue `sent` envelope is expired
 * (expireIfDue: status, audit event, sender mail) before it is shown, so it never appears under
 * waiting / action_required and always under closed, even while the expiry job is not running.
 */
async function expireOverdueIn(deps: Deps, workspaceId: string): Promise<void> {
  const due = await deps.db
    .select()
    .from(envelopes)
    .where(and(eq(envelopes.workspaceId, workspaceId), eq(envelopes.status, 'sent'), lte(envelopes.expiresAt, deps.clock())))
    .limit(EXPIRE_ON_READ_BATCH)
  for (const env of due) await expireIfDue(deps, env)
}

function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
}

export async function listEnvelopes(deps: Deps, auth: AuthContext, query: Query): Promise<Paginated<EnvelopeSummary>> {
  const limit = query.limit ?? 25
  const view = query.view ?? 'all'
  const me = auth.email.toLowerCase()
  await expireOverdueIn(deps, auth.workspaceId)
  const now = deps.clock()
  const conds: (SQL | undefined)[] = [eq(envelopes.workspaceId, auth.workspaceId)]
  // Still `sent` but past the deadline (more overdue rows than one batch): candidates for closed, expired below.
  const overdue = and(eq(envelopes.status, 'sent'), lte(envelopes.expiresAt, now))
  // Team envelope sharing (ee): members may be limited to the envelopes they created.
  if (!(await envelopeAccessFor(deps, { workspaceId: auth.workspaceId, userId: auth.userId, role: auth.role })).seeAll) {
    conds.push(eq(envelopes.createdBy, auth.userId))
  }

  const iAmSigner = exists(
    deps.db
      .select({ one: sql`1` })
      .from(recipients)
      .where(and(eq(recipients.envelopeId, envelopes.id), eq(recipients.email, me), eq(recipients.role, 'signer'), inArray(recipients.status, ['sent', 'viewed']))),
  )
  switch (view) {
    case 'drafts':
      conds.push(eq(envelopes.status, 'draft'))
      break
    case 'completed':
      conds.push(eq(envelopes.status, 'completed'))
      break
    case 'closed':
      conds.push(or(inArray(envelopes.status, CLOSED), overdue))
      break
    case 'action_required':
      // Narrowed in SQL to "I am an invited signer"; the exact routing-turn check runs below.
      conds.push(eq(envelopes.status, 'sent'), iAmSigner)
      break
    case 'waiting':
      conds.push(eq(envelopes.status, 'sent'), eq(envelopes.createdBy, auth.userId))
      break
  }
  if (query.q) {
    const pattern = likePattern(query.q)
    conds.push(
      or(
        sql`lower(${envelopes.title}) like ${pattern} escape '\\'`,
        exists(
          deps.db
            .select({ one: sql`1` })
            .from(recipients)
            .where(
              and(
                eq(recipients.envelopeId, envelopes.id),
                or(sql`lower(${recipients.name}) like ${pattern} escape '\\'`, sql`lower(${recipients.email}) like ${pattern} escape '\\'`),
              ),
            ),
        ),
      ),
    )
  }
  // Dashboard chips (#168). They only narrow: the access condition above still applies, so a member limited to
  // their own envelopes gets nothing for sender=others or another user's id.
  if (query.sentAfter) conds.push(gte(envelopes.sentAt, new Date(query.sentAfter))) // drafts have no sentAt: never match
  if (query.sender === 'me') conds.push(eq(envelopes.createdBy, auth.userId))
  else if (query.sender === 'others') conds.push(ne(envelopes.createdBy, auth.userId))
  else if (query.sender) conds.push(eq(envelopes.createdBy, query.sender))
  if (query.cursor) {
    const c = decodeCursor(query.cursor)
    if (c) conds.push(afterCursor(c))
  }

  const fetchBatch = (after: { updatedAt: Date; id: string } | null) =>
    deps.db
      .select({ env: envelopes, sender: { id: users.id, name: users.name, email: users.email } })
      .from(envelopes)
      .innerJoin(users, eq(users.id, envelopes.createdBy))
      .where(and(...conds, after ? afterCursor(after) : undefined))
      .orderBy(desc(envelopes.updatedAt), desc(envelopes.id))
      .limit(limit + 1)

  const items: EnvelopeSummary[] = []
  let last: { updatedAt: Date; id: string } | null = null
  let exhausted = false
  // action_required / waiting also need the per-row routing-turn check, so a batch may yield fewer items:
  // keep reading batches (bounded) until the page is full or the rows run out.
  for (let round = 0; round < 10 && items.length < limit && !exhausted; round++) {
    const batch = await fetchBatch(last)
    exhausted = batch.length <= limit
    const recips = await recipientsByEnvelope(deps.db, batch.map((b) => b.env.id))
    for (const [i, row] of batch.entries()) {
      if (items.length === limit) {
        exhausted = false
        break
      }
      if (i === limit) break // the +1 probe row: it is read again by the next batch
      last = { updatedAt: row.env.updatedAt, id: row.env.id }
      const env = isOverdue(row.env, now) ? await expireIfDue(deps, row.env) : row.env
      if (view === 'closed' && !CLOSED.includes(env.status)) continue
      if ((view === 'action_required' || view === 'waiting') && env.status !== 'sent') continue
      const rs = recips.get(env.id) ?? []
      const mustAct = actionRequiredFor(env, rs, me)
      if (view === 'action_required' && !mustAct) continue
      if (view === 'waiting' && mustAct) continue
      items.push(toSummary(env, row.sender, rs, me))
    }
  }
  const nextCursor = !exhausted && last ? encodeCursor(last.updatedAt, last.id) : null
  return { items, nextCursor }
}
