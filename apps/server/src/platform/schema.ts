import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// Owner: platform (ratelimit.ts). Fixed-window rate-limit counters shared by every server instance when
// STATE_STORE=db (default on Vercel). Single-process deployments count in memory and never touch this table.
// Times are epoch milliseconds; expires_at = window_start + window length, for lazy cleanup.
export const rateLimits = sqliteTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: integer('window_start').notNull(),
    count: integer('count').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] }), index('rate_limits_expires_idx').on(t.expiresAt)],
)

// Owner: platform (jobs.ts). One row per background job name: a lease so that, with several server instances
// (STATE_STORE=db, default on Vercel), a job runs on at most one instance at a time, and the time its last run
// finished, so opportunistic runs respect the job's interval across instances. Epoch milliseconds.
export const jobLeases = sqliteTable('job_leases', {
  name: text('name').primaryKey(),
  holder: text('holder').notNull(),
  expiresAt: integer('expires_at').notNull(),
  acquiredAt: integer('acquired_at').notNull(),
  lastFinishedAt: integer('last_finished_at'),
})
