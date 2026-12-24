import { communityEntitlementProvider } from '../modules/entitlements/provider'
import type { Config } from './config'
import type { Deps } from './context'
import { configureSqlite, createDb, schema, type DbHandle } from './db'
import type { Hooks } from './hooks'
import type { Logger } from './logger'
import { createConsoleMailer, createOutboxMailer, createSmtpMailer, type Mailer } from './mail/index'
import { noopOrgAudit } from './org-audit'
import type { QuillsignPlugin } from './plugin-api'
import { ensureSchema } from './schema-sync'
import { createFsStorage } from './storage/index'
import path from 'node:path'

/** Build the Deps object from config (used by main.ts and testing/createTestApp). */
export async function buildDeps(
  config: Config,
  log: Logger,
  opts: { clock?: () => Date; mailer?: Mailer; plugins?: QuillsignPlugin[] } = {},
): Promise<{ deps: Deps; dbHandle: DbHandle }> {
  const dbHandle = createDb(config.databaseUrl)
  await configureSqlite(dbHandle.client)
  const db = dbHandle.db
  const clock = opts.clock ?? (() => new Date())

  if (config.dbAutoPush) {
    const pluginSchemas = Object.assign({}, ...(opts.plugins ?? []).map((p) => p.schema ?? {}))
    await ensureSchema(db, { ...schema, ...pluginSchemas }, log)
  }

  const mailer =
    opts.mailer ??
    (config.mailDriver === 'outbox'
      ? createOutboxMailer(config.dataDir, config.mailFrom, clock)
      : config.mailDriver === 'smtp'
        ? createSmtpMailer(config.smtpUrl!, config.mailFrom)
        : createConsoleMailer(log))

  const hooks: Hooks = {
    entitlementProvider: communityEntitlementProvider({ config, db }),
    branding: async () => null,
    orgAudit: noopOrgAudit,
  }

  const deps: Deps = {
    config,
    db,
    storage: createFsStorage(path.join(config.dataDir, 'files')),
    mailer,
    clock,
    hooks,
    log,
  }
  return { deps, dbHandle }
}
