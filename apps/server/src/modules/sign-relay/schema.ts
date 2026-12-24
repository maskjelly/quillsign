import { blob, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// Owner: sign-relay module. Shared pair store used when several server instances serve requests (STATE_STORE=db,
// default on Vercel): the phone's PUT and the desktop's GET may land on different instances. Single-process
// deployments keep pairs in memory (store.ts) and never touch this table. Rows hold only ciphertext and token
// hashes; times are epoch milliseconds (plain integers so the store can compare them in SQL).
export const signRelayPairs = sqliteTable(
  'sign_relay_pairs',
  {
    id: text('id').primaryKey(),
    /** SHA-256 of the write token the desktop put in the QR link's fragment. */
    writeTokenHash: blob('write_token_hash', { mode: 'buffer' }).notNull(),
    /** SHA-256 of the read token returned to the desktop. */
    readTokenHash: blob('read_token_hash', { mode: 'buffer' }).notNull(),
    /** The phone's one upload; null until it arrives. */
    ciphertext: blob('ciphertext', { mode: 'buffer' }),
    bytes: integer('bytes').notNull().default(0),
    /** SHA-256 (hex) of the creating client's IP, for the per-IP live pair cap. */
    ipHash: text('ip_hash').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('sign_relay_pairs_expires_idx').on(t.expiresAt), index('sign_relay_pairs_ip_idx').on(t.ipHash)],
)
