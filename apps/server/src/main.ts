import { serve } from '@hono/node-server'
import { createApp } from './app'
import { ConfigError, loadConfig } from './platform/config'
import { buildDeps } from './platform/deps'
import { prepareAdminBootstrap } from './modules/auth/bootstrap'
import { authCleanupJob } from './modules/auth/jobs'
import { registerEnvelopeJobs } from './modules/completion/jobs'
import { registerOpsJobs } from './modules/ops/jobs'
import { automaticRemindersJob } from './modules/reminders/job'
import { retentionJob } from './modules/retention/job'
import { registerWebhookJobs } from './modules/webhooks/jobs'
import { registerJob, startJobs } from './platform/jobs'
import { createLogger } from './platform/logger'
import { loadPlugins } from './platform/plugins'
import { SchemaSyncError } from './platform/schema-sync'

async function main() {
  const config = loadConfig()
  const log = createLogger(config.logLevel, { service: 'quillsign' })
  const plugins = await loadPlugins(log)
  const { deps, dbHandle } = await buildDeps(config, log, { plugins })
  // Serve the built web app unless running the Vite dev server (development).
  const app = await createApp(deps, { plugins, serveWeb: config.nodeEnv !== 'development' })
  registerJob(authCleanupJob)
  registerEnvelopeJobs()
  registerJob(automaticRemindersJob)
  registerJob(retentionJob)
  registerWebhookJobs()
  registerOpsJobs(config)
  const stopJobs = startJobs(deps)

  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
    log.info('quillsign server listening', {
      url: `http://${info.address}:${info.port}`,
      appUrl: config.appUrl,
      mode: config.mode,
      dataDir: config.dataDir,
      mail: config.mailDriver,
      edition: plugins.length ? 'community+ee' : 'community',
    })
    // Self-host without an administrator: log the one-time setup token after the listening line (task #94).
    prepareAdminBootstrap(deps).catch((err) => log.error('admin bootstrap check failed', { err: String(err) }))
  })

  const shutdown = (signal: string) => {
    log.info('shutting down', { signal })
    stopJobs()
    server.close(() => {
      dbHandle.close()
      process.exit(0)
    })
    setTimeout(() => process.exit(0), 3000).unref()
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((err) => {
  if (err instanceof ConfigError || err instanceof SchemaSyncError) {
    console.error(err.message)
  } else {
    console.error(err)
  }
  process.exit(1)
})
