// Production bundle: src/main.ts -> dist/main.js (docs/ARCHITECTURE.md §1.1). Run with `pnpm build`.
import { existsSync, statSync } from 'node:fs'
import { cp, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const eePresent = existsSync(path.join(here, '../../ee/server/src/index.ts'))

await rm(path.join(here, 'dist'), { recursive: true, force: true })
await build({
  entryPoints: [path.join(here, 'src/main.ts')],
  outfile: path.join(here, 'dist/main.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  // Native / heavy runtime deps stay in node_modules. drizzle-kit is loaded for DB_AUTO_PUSH=1 and to adopt a push-created database.
  external: ['@libsql/client', 'libsql', 'drizzle-kit', 'drizzle-kit/*', 'nodemailer', ...(eePresent ? [] : ['@quillsign/ee-server'])],
  banner: { js: "import { createRequire as __qsCreateRequire } from 'node:module'; const require = __qsCreateRequire(import.meta.url);" },
  logLevel: 'info',
})
// Worker-thread entries (security #85, #154): every src/**/*.worker.ts is bundled to dist/<basename>.js, next to
// dist/main.js, where platform/workers/bounded-pool.ts resolveWorker() loads it (e.g. pdf-inspect.worker.js,
// completion-render.worker.js). The basenames must be unique.
const workerSources = (await readdir(path.join(here, 'src'), { recursive: true }))
  .filter((f) => /\.worker\.ts$/.test(f))
  .map((f) => path.join(here, 'src', f))
  .sort()
if (workerSources.length === 0) throw new Error('no src/**/*.worker.ts entries found')
const workerOut = (src) => path.join(here, 'dist', `${path.basename(src, '.ts')}.js`)
const dupes = workerSources.map(workerOut).filter((o, i, all) => all.indexOf(o) !== i)
if (dupes.length) throw new Error(`worker basenames collide: ${dupes.join(', ')}`)
for (const src of workerSources) {
  await build({
    entryPoints: [src],
    outfile: workerOut(src),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node26',
    sourcemap: true,
    banner: { js: "import { createRequire as __qsCreateRequire } from 'node:module'; const require = __qsCreateRequire(import.meta.url);" },
    logLevel: 'info',
  })
}
// A missing worker bundle would only show up at runtime as every upload/completion failing (#155): fail the build.
const missingWorkers = workerSources.map(workerOut).filter((o) => !existsSync(o) || statSync(o).size === 0)
if (missingWorkers.length) throw new Error(`worker bundles missing after build: ${missingWorkers.join(', ')}`)
console.log(`bundled ${workerSources.length} workers: ${workerSources.map((s) => path.basename(workerOut(s))).join(', ')}`)

// Embedded PDF fonts (+ their OFL licences). In the bundle import.meta.url is dist/main.js, so
// @quillsign/core/fonts-node fontsDir() finds them at dist/assets/fonts.
const fontsSrc = path.join(here, '../../packages/core/assets/fonts')
const fontsOut = path.join(here, 'dist/assets/fonts')
const fontFiles = (await readdir(fontsSrc)).filter((f) => /\.(ttf|otf|txt)$/i.test(f))
if (!fontFiles.some((f) => /\.ttf$/i.test(f))) throw new Error(`no fonts found in ${fontsSrc}`)
await Promise.all(fontFiles.map((f) => cp(path.join(fontsSrc, f), path.join(fontsOut, f))))
console.log(`copied ${fontFiles.length} font/licence files to dist/assets/fonts`)
// Database migrations (task #121): platform/migrate.ts migrationsFolder() finds them at dist/drizzle.
const migrationsSrc = path.join(here, 'drizzle')
if (!existsSync(path.join(migrationsSrc, 'meta/_journal.json'))) throw new Error(`no migrations in ${migrationsSrc}`)
await cp(migrationsSrc, path.join(here, 'dist/drizzle'), { recursive: true })
console.log('copied migrations to dist/drizzle')
console.log(`server bundle built (ee ${eePresent ? 'included' : 'not present'})`)
