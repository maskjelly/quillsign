import { communityEntitlementProvider } from '../modules/entitlements/provider'
import type { Config } from './config'
import type { Deps } from './context'
import { configureSqlite, createDb, schema, type DbHandle } from './db'
import type { Hooks } from './hooks'
import type { Logger } from './logger'
import { createConsoleMailer, createOutboxMailer, createResendMailer, createSmtpMailer, type Mailer } from './mail/index'
import { noopOrgAudit } from './org-audit'
import type { QuillsignPlugin } from './plugin-api'
import { runMigrations } from './migrate'
import { ensureSchema } from './schema-sync'
import { migrateSealKeys } from '../modules/seal/keys'
import { migrateWebhookSecrets } from '../modules/webhooks/secrets'
import { loadSecretBox } from './secret-box'
import { createStorage } from './storage/index'

/** Build the Deps object from config (used by main.ts and testing/createTestApp). */
export async function buildDeps(
  config: Config,
  log: Logger,
  opts: { clock?: () => Date; mailer?: Mailer; plugins?: QuillsignPlugin[]; env?: Record<string, string | undefined> } = {},
): Promise<{ deps: Deps; dbHandle: DbHandle }> {
  // Before opening the database: a malformed key is a ConfigError (readable message, exit 1).
  const secrets = loadSecretBox(opts.env ?? process.env, { production: config.isProduction })
  const dbHandle = createDb(config.databaseUrl, config.databaseAuthToken)
  await configureSqlite(dbHandle.client)
  const db = dbHandle.db
  const clock = opts.clock ?? (() => new Date())

  const pluginSchemas = Object.assign({}, ...(opts.plugins ?? []).map((p) => p.schema ?? {}))
  if (config.dbAutoPush) {
    // Development/tests (and DB_AUTO_PUSH=1): sync the schema directly, no migration files involved.
    await ensureSchema(db, { ...schema, ...pluginSchemas }, log)
  } else if (config.isProduction && config.migrateOnBoot) {
    // Production: apply apps/server/drizzle migrations; adopts databases created by DB_AUTO_PUSH (task #121).
    // On Vercel the build applies them once (apps/server/vercel-build.mjs), so cold starts never race on migrate().
    await runMigrations(db, { ...schema, ...pluginSchemas }, log)
  }

  const mailer =
    opts.mailer ??
    (config.mailDriver === 'outbox'
      ? createOutboxMailer(config.dataDir, config.mailFrom, clock)
      : config.mailDriver === 'smtp'
        ? createSmtpMailer(config.smtpUrl!, config.mailFrom)
        : config.mailDriver === 'resend'
          ? createResendMailer({ apiKey: config.resendApiKey!, from: config.mailFrom })
          : createConsoleMailer(log))

  const hooks: Hooks = {
    entitlementProvider: communityEntitlementProvider({ config, db }),
    branding: async () => null,
    orgAudit: noopOrgAudit,
  }

  const deps: Deps = {
    config,
    db,
    storage: createStorage(config),
    mailer,
    clock,
    hooks,
    log,
    secrets,
  }

  if (secrets.devKey) log.warn('stored secrets use the built-in development key; set QUILLSIGN_SECRET_KEY before production')
  else if (!secrets.configured) log.warn('QUILLSIGN_SECRET_KEY is not set: webhooks, SIEM destinations and SSO cannot store new secrets until it is (openssl rand -base64 32)')
  // Encrypt webhook secrets stored before task #188 (idempotent). ee seals its own tables when it registers.
  await migrateWebhookSecrets(deps).catch((err) => log.error('webhook secret migration failed', { err: String(err) }))
  // Re-seal the document seal key under the active instance key after rotation (task #241, idempotent).
  await migrateSealKeys(deps).catch((err) => log.error('seal key migration failed', { err: String(err) }))
  return { deps, dbHandle }
}
