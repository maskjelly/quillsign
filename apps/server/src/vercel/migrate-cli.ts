import { loadConfig, ConfigError } from '../platform/config'
import { buildDeps } from '../platform/deps'
import { createLogger } from '../platform/logger'
import { loadPlugins } from '../platform/plugins'
import { SchemaSyncError } from '../platform/schema-sync'

// Build-time migrations for Vercel (apps/server/vercel-build.mjs): apply apps/server/drizzle to the Turso database once
// per deployment build, so function cold starts never run (or race on) migrate(). Same path as a self-host boot.
async function main() {
  const config = loadConfig(process.env, { migrateOnBoot: true })
  if (!config.isProduction) throw new ConfigError('migrate-cli runs production migrations only (NODE_ENV=production)')
  const log = createLogger(config.logLevel, { service: 'quillsign-migrate' })
  const plugins = await loadPlugins(log)
  const { dbHandle } = await buildDeps(config, log, { plugins })
  dbHandle.close()
  log.info('migrations up to date', { edition: plugins.length ? 'community+ee' : 'community' })
}

main().catch((err) => {
  console.error(err instanceof ConfigError || err instanceof SchemaSyncError ? err.message : err)
  process.exit(1)
})
