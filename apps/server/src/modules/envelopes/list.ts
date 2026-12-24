import type { EnvelopeSummary, Paginated } from '@quillsign/core'
import { and, desc, eq, exists, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import { users } from '../auth/schema'
import { recipientsByEnvelope } from './load'
import type { listEnvelopesQuerySchema } from '@quillsign/core/api/schemas'
import { actionRequiredFor, toSummary } from './serialize'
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

function likePattern(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
}

export async function listEnvelopes(deps: Deps, auth: AuthContext, query: Query): Promise<Paginated<EnvelopeSummary>> {
  const limit = query.limit ?? 25
  const view = query.view ?? 'all'
  const me = auth.email.toLowerCase()
  const conds: (SQL | undefined)[] = [eq(envelopes.workspaceId, auth.workspaceId)]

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
      conds.push(inArray(envelopes.status, ['declined', 'voided', 'expired']))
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
      const rs = recips.get(row.env.id) ?? []
      const mustAct = actionRequiredFor(row.env, rs, me)
      if (view === 'action_required' && !mustAct) continue
      if (view === 'waiting' && mustAct) continue
      items.push(toSummary(row.env, row.sender, rs, me))
    }
  }
  const nextCursor = !exhausted && last ? encodeCursor(last.updatedAt, last.id) : null
  return { items, nextCursor }
}
