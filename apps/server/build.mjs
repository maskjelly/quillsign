// Production bundle: src/main.ts -> dist/main.js (docs/ARCHITECTURE.md §1.1). Run with `pnpm build`.
import { existsSync } from 'node:fs'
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
  // Native / heavy runtime deps stay in node_modules. drizzle-kit is only loaded when DB_AUTO_PUSH=1.
  external: ['@libsql/client', 'libsql', 'drizzle-kit', 'drizzle-kit/*', 'nodemailer', ...(eePresent ? [] : ['@quillsign/ee-server'])],
  banner: { js: "import { createRequire as __qsCreateRequire } from 'node:module'; const require = __qsCreateRequire(import.meta.url);" },
  logLevel: 'info',
})
// Bounded PDF inspection worker (security #85): loaded by src/modules/envelopes/pdf-inspect-pool.ts from
// dist/pdf-inspect.worker.js, next to dist/main.js.
await build({
  entryPoints: [path.join(here, 'src/modules/envelopes/pdf-inspect.worker.ts')],
  outfile: path.join(here, 'dist/pdf-inspect.worker.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  banner: { js: "import { createRequire as __qsCreateRequire } from 'node:module'; const require = __qsCreateRequire(import.meta.url);" },
  logLevel: 'info',
})

// Embedded PDF fonts (+ their OFL licences). In the bundle import.meta.url is dist/main.js, so
// @quillsign/core/fonts-node fontsDir() finds them at dist/assets/fonts.
const fontsSrc = path.join(here, '../../packages/core/assets/fonts')
const fontsOut = path.join(here, 'dist/assets/fonts')
const fontFiles = (await readdir(fontsSrc)).filter((f) => /\.(ttf|otf|txt)$/i.test(f))
if (!fontFiles.some((f) => /\.ttf$/i.test(f))) throw new Error(`no fonts found in ${fontsSrc}`)
await Promise.all(fontFiles.map((f) => cp(path.join(fontsSrc, f), path.join(fontsOut, f))))
console.log(`copied ${fontFiles.length} font/licence files to dist/assets/fonts`)
console.log(`server bundle built (ee ${eePresent ? 'included' : 'not present'})`)
