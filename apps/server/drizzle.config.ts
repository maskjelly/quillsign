import path from 'node:path'
import { defineConfig } from 'drizzle-kit'

// Used by `pnpm --filter @quillsign/server db:push` (fallback) and, before release, the baseline migration.
// Schema files are globbed per module (decision arch:schema-ownership).
const dataDir = path.resolve(import.meta.dirname, '../..', process.env.DATA_DIR ?? '.data/default')

export default defineConfig({
  dialect: 'turso',
  schema: ['./src/modules/*/schema.ts', '../../ee/server/src/*/schema.ts'],
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? `file:${path.join(dataDir, 'quillsign.db')}` },
})
