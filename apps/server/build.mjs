// Production bundle: src/main.ts -> dist/main.js (docs/ARCHITECTURE.md §1.1). Run with `pnpm build`.
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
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
console.log(`server bundle built (ee ${eePresent ? 'included' : 'not present'})`)
