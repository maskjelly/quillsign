import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../../app'
import { loadConfig } from '../../platform/config'
import { buildDeps } from '../../platform/deps'
import { silentLogger } from '../../platform/logger'
import { loadPlugins } from '../../platform/plugins'
import { coverage, stubFor } from './coverage'
import { buildOpenApiDocument, fragmentsFor, operationsOf } from './document'
import { renderDocsHtml } from './html'

// Re-runnable generator (task #103). Builds a throwaway app (temp DATA_DIR, cloud mode, ee plugin if present) so
// the route table is complete, then:
//   pnpm --filter @quillsign/server openapi:missing          list undocumented routes with paste-ready stubs (exit 1 if any)
//   pnpm --filter @quillsign/server openapi -- <out.json>    write the full document (+ <out>.html) to a file
// The server itself needs no build step: /api/openapi.json is generated at runtime from the same code.

const STRIPE_STUB = { STRIPE_SECRET_KEY: 'sk_stub', STRIPE_WEBHOOK_SECRET: 'whsec_stub', STRIPE_PRICE_PRO: 'price_stub', STRIPE_PRICE_TEAM: 'price_stub' }

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--')
  const missingOnly = args.includes('--missing')
  const out = args.find((a) => !a.startsWith('--'))

  // Mount everything that can be mounted, so stale or missing docs show up.
  for (const [k, v] of Object.entries(STRIPE_STUB)) process.env[k] ??= v
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-openapi-'))
  try {
    const config = loadConfig(
      { NODE_ENV: 'test', RATE_LIMIT: 'off', MAIL_DRIVER: 'outbox', APP_URL: 'http://localhost:5173', DATA_DIR: dataDir, QUILLSIGN_MODE: 'cloud' },
      { dbAutoPush: true },
    )
    const plugins = await loadPlugins(silentLogger)
    const { deps, dbHandle } = await buildDeps(config, silentLogger, { plugins })
    const app = await createApp(deps, { plugins })
    const fragments = fragmentsFor(plugins)
    const { undocumented, unserved } = coverage(app.routes, operationsOf(fragments))
    dbHandle.close()

    if (undocumented.length) {
      console.log(`${undocumented.length} undocumented route(s). Describe them in apps/server/src/modules/openapi/paths/<area>.ts (community) or ee/server/src/openapi/<feature>.ts (ee):\n`)
      console.log(undocumented.map(stubFor).join('\n'))
    }
    if (unserved.length) console.log(`\nDocumented but not mounted:\n${unserved.map((op) => `  ${op.method.toUpperCase()} ${op.path}`).join('\n')}`)
    if (missingOnly) {
      if (!undocumented.length && !unserved.length) console.log('Every mounted /api route is documented.')
      process.exitCode = undocumented.length || unserved.length ? 1 : 0
      return
    }

    const doc = buildOpenApiDocument({ version: config.version, fragments })
    const target = path.resolve(process.env.INIT_CWD ?? process.cwd(), out ?? 'openapi.json')
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, `${JSON.stringify(doc, null, 2)}\n`)
    await writeFile(target.replace(/\.json$/, '') + '.html', renderDocsHtml(doc))
    console.log(`Wrote ${target} (${Object.keys(doc.paths as object).length} paths) and its .html rendering.`)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
