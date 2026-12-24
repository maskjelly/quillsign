// Vercel build (one project for SPA + API, docs/DEPLOY-VERCEL.md). Run from the repo root by vercel.ts buildCommand.
// Emits the Build Output API v3 tree (.vercel/output), which Vercel deploys as-is:
//   static/                 apps/web/dist (SPA; fallback to index.html)
//   functions/api.func      src/vercel/api.ts: the Hono app for /api/* and /sign/:token, plus worker bundles,
//                           embedded fonts, migrations and web/index.html
//   functions/jobs.func     src/vercel/jobs.ts: private, schedule/v1beta trigger only (Vercel Schedules in vercel.ts)
// Then, when a database is configured (TURSO_DATABASE_URL / DATABASE_URL), applies the drizzle migrations once,
// at build time, so function cold starts never run migrate().
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const out = path.join(root, '.vercel/output')
const NODE_RUNTIME = 'nodejs26.x'

const banner = { js: "import { createRequire as __qsCreateRequire } from 'node:module'; const require = __qsCreateRequire(import.meta.url);" }
// The native libsql binding serves only file:/:memory: databases, which never exist on Vercel (Turso over HTTP).
// Stub it so no platform-specific .node file has to ship; using a local database there fails with a clear error.
const stubNativeLibsql = {
  name: 'stub-native-libsql',
  setup(b) {
    b.onResolve({ filter: /^libsql$/ }, () => ({ path: 'libsql', namespace: 'qs-stub' }))
    b.onLoad({ filter: /.*/, namespace: 'qs-stub' }, () => ({
      contents:
        'export default class Database { constructor() { throw new Error("local SQLite is not available on Vercel: set TURSO_DATABASE_URL/DATABASE_URL to a libsql:// or https:// URL") } }',
      loader: 'js',
    }))
  },
}
const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: 'linked',
  banner,
  plugins: [stubNativeLibsql],
  // drizzle-kit is only loaded lazily for DB_AUTO_PUSH / schema adoption; ws' optional native speedups.
  external: ['drizzle-kit', 'drizzle-kit/*', 'bufferutil', 'utf-8-validate'],
  logLevel: 'warning',
}

function run(cmd, args, env = process.env) {
  console.log(`$ ${cmd} ${args.join(' ')}`)
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env })
}

async function workerSources() {
  const files = (await readdir(path.join(here, 'src'), { recursive: true })).filter((f) => /\.worker\.ts$/.test(f))
  if (files.length === 0) throw new Error('no src/**/*.worker.ts entries found')
  return files.map((f) => path.join(here, 'src', f)).sort()
}

/** One Node.js function directory: bundle + worker bundles (resolveWorker loads ./<name>.js) + fonts + migrations. */
async function buildFunction(name, entry, vcConfig = {}, extra = async () => {}) {
  const dir = path.join(out, 'functions', `${name}.func`)
  await mkdir(dir, { recursive: true })
  await build({ ...common, entryPoints: [path.join(here, entry)], outfile: path.join(dir, 'index.js') })
  for (const src of await workerSources()) {
    await build({ ...common, entryPoints: [src], outfile: path.join(dir, `${path.basename(src, '.ts')}.js`) })
  }
  await cp(path.join(root, 'packages/core/assets/fonts'), path.join(dir, 'assets/fonts'), { recursive: true })
  await cp(path.join(here, 'drizzle'), path.join(dir, 'drizzle'), { recursive: true })
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
  await writeFile(
    path.join(dir, '.vc-config.json'),
    JSON.stringify({ runtime: NODE_RUNTIME, handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, ...vcConfig }, null, 2),
  )
  await extra(dir)
  console.log(`built functions/${name}.func`)
}

// Security headers for the static SPA, matching platform/http.ts securityHeaders for non-API pages.
const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

await rm(out, { recursive: true, force: true })

run('pnpm', ['--filter', '@quillsign/web', 'build'])
const webDist = path.join(root, 'apps/web/dist')
if (!existsSync(path.join(webDist, 'index.html'))) throw new Error('apps/web/dist/index.html missing after build')
await cp(webDist, path.join(out, 'static'), { recursive: true })

await buildFunction('api', 'src/vercel/api.ts', { maxDuration: 300 }, async (dir) => {
  await mkdir(path.join(dir, 'web'), { recursive: true })
  await cp(path.join(webDist, 'index.html'), path.join(dir, 'web/index.html'))
})
await buildFunction('jobs', 'src/vercel/jobs.ts', { maxDuration: 300, experimentalTriggers: [{ type: 'schedule/v1beta' }] })

await writeFile(
  path.join(out, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
        {
          src: '^/(?!api/|sign/)(.*)$',
          headers: { 'Content-Security-Policy': CSP, 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' },
          continue: true,
        },
        { src: '^/api(?:/.*)?$', dest: '/api' },
        // The signer page goes through the app: its frame-ancestors CSP depends on the token (modules/signing/frame-policy).
        { src: '^/sign/[^/]+/?$', dest: '/api' },
        { handle: 'filesystem' },
        { src: '^/(.*)$', dest: '/index.html', headers: { 'Cache-Control': 'no-cache' } },
      ],
    },
    null,
    2,
  ),
)

// Build-time migrations against Turso (never on cold start). Skipped when no database is configured (e.g. a
// local `vercel build` without env), in which case the functions refuse to boot until one is.
if (process.env.TURSO_DATABASE_URL || process.env.DATABASE_URL) {
  const tmp = path.join(root, '.vercel/quillsign-migrate')
  await rm(tmp, { recursive: true, force: true })
  await build({ ...common, entryPoints: [path.join(here, 'src/vercel/migrate-cli.ts')], outfile: path.join(tmp, 'index.mjs') })
  await cp(path.join(here, 'drizzle'), path.join(tmp, 'drizzle'), { recursive: true })
  run(process.execPath, [path.join(tmp, 'index.mjs')], { ...process.env, VERCEL: process.env.VERCEL ?? '1' })
} else {
  console.warn('no TURSO_DATABASE_URL/DATABASE_URL: database migrations not applied')
}
console.log('vercel build output ready in .vercel/output')
