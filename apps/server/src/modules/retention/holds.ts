import { sql } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db'
import type { LegalHoldInfo } from '../../platform/hooks'

// Community read of ee legal holds (task #190, decision commercial:retention).
// Holds are stored by ee in the `legal_holds` table (ee/server/src/retention/schema.ts) and stay effective even
// when ee is not loaded (license lapsed, ee/ removed, plugin disabled). Without the ee hook, community delete and
// purge paths still find them here. This file reads the table with raw SQL on purpose: community code never
// imports ee/, and declaring the table in the community schema would make schema sync create it everywhere.
// Columns read: id, envelope_id, reason, placed_at (ms), placed_by_id, placed_by_label, released_at (null = active).

const TABLE = 'legal_holds'
/** Stay well under SQLite's bound-parameter limit when the retention job asks about many envelopes. */
const CHUNK = 500

interface HoldRow {
  id: string
  envelope_id: string
  reason: string
  placed_at: number
  placed_by_id: string | null
  placed_by_label: string
}

async function holdTableExists(db: Db | Tx): Promise<boolean> {
  const rows = await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${TABLE}`)
  return rows.length > 0
}

/**
 * Active legal holds among `envelopeIds`, read straight from the `legal_holds` table (empty when it does not exist).
 * When several holds are active on one envelope, the earliest placed is returned.
 */
export async function storedLegalHolds(db: Db | Tx, envelopeIds: string[]): Promise<Map<string, LegalHoldInfo>> {
  const out = new Map<string, LegalHoldInfo>()
  const ids = [...new Set(envelopeIds)]
  if (ids.length === 0 || !(await holdTableExists(db))) return out
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK)
    const rows = await db.all<HoldRow>(
      sql`SELECT id, envelope_id, reason, placed_at, placed_by_id, placed_by_label FROM legal_holds
          WHERE released_at IS NULL AND envelope_id IN (${sql.join(
            chunk.map((id) => sql`${id}`),
            sql`, `,
          )})
          ORDER BY placed_at ASC, id ASC`,
    )
    for (const r of rows) {
      if (out.has(r.envelope_id)) continue
      out.set(r.envelope_id, {
        id: r.id,
        envelopeId: r.envelope_id,
        reason: r.reason,
        placedAt: new Date(Number(r.placed_at)),
        placedBy: { id: r.placed_by_id, label: r.placed_by_label },
      })
    }
  }
  return out
}
