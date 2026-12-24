import path from 'node:path'
import { defineConfig } from 'drizzle-kit'

// Used by `pnpm --filter @quillsign/server db:generate` (migrations in ./drizzle, applied on production boot) and db:push.
// drizzle-kit loads this file as CommonJS, where import.meta.dirname is undefined: it runs from apps/server.
// Schema files are globbed per module (decision arch:schema-ownership).
const dataDir = path.resolve(import.meta.dirname ?? process.cwd(), '../..', process.env.DATA_DIR ?? '.data/default')

export default defineConfig({
  dialect: 'turso',
  schema: ['./src/modules/*/schema.ts', './src/platform/schema.ts', '../../ee/server/src/*/schema.ts'],
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? `file:${path.join(dataDir, 'quillsign.db')}` },
})
