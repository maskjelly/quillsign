import { integer, text } from 'drizzle-orm/sqlite-core'

// Column helpers shared by module schemas (docs/ARCHITECTURE.md §3.1). Postgres-portable conventions:
// text prefixed ids, integer timestamp_ms (UTC), integer booleans, text JSON. No SQL defaults for times:
// services always set them from deps.clock() so tests control time.

export const id = () => text('id').primaryKey()
export const ts = (name: string) => integer(name, { mode: 'timestamp_ms' })
export const bool = (name: string) => integer(name, { mode: 'boolean' })
export const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>()
export const createdAt = () => ts('created_at').notNull()
export const updatedAt = () => ts('updated_at').notNull()
