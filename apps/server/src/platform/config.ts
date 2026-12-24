import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { parseTrustProxy, type TrustProxy } from './proxy'

// All configuration, parsed once from env (docs/ARCHITECTURE.md §1.2, decision arch:env). Fail fast, readable.

const here = path.dirname(fileURLToPath(import.meta.url))

/** Repo root: walk up from this file to the directory holding pnpm-workspace.yaml (works from src/ and dist/). */
export function findRepoRoot(start = here): string {
  let dir = start
  for (;;) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return process.cwd()
    dir = parent
  }
}

const bool01 = z.enum(['0', '1', 'true', 'false']).transform((v) => v === '1' || v === 'true')
const port = z.coerce.number().int().min(1).max(65535)

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: port.default(8787),
  HOST: z.string().min(1).optional(),
  WEB_PORT: port.default(5173),
  APP_URL: z.url().optional(),
  DATA_DIR: z.string().min(1).optional(),
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_AUTH_TOKEN: z.string().min(1).optional(),
  DB_MIGRATE_ON_BOOT: bool01.optional(),
  DB_AUTO_PUSH: bool01.optional(),
  STORAGE_DRIVER: z.enum(['fs', 'blob']).default('fs'),
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  MAIL_DRIVER: z.enum(['outbox', 'smtp', 'console', 'resend']).optional(),
  SMTP_URL: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().min(3).optional(),
  QUILLSIGN_MODE: z.enum(['selfhost', 'cloud']).default('selfhost'),
  QUILLSIGN_LICENSE_KEY: z.string().optional(),
  QUILLSIGN_LICENSE_PUBLIC_KEY: z.string().optional(),
  ADMIN_BOOTSTRAP_TOKEN: z.string().min(24, 'must be at least 24 characters (e.g. openssl rand -base64 32)').max(256).optional(),
  MAX_UPLOAD_MB: z.coerce.number().positive().max(1024).default(25),
  ENVELOPE_DEFAULT_EXPIRY_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  SIGNER_DOWNLOAD_DAYS: z.coerce.number().int().min(1).default(365),
  RETENTION_WARNING_DAYS: z.coerce.number().int().min(0).max(365).default(30),
  RETENTION_DRY_RUN: bool01.default(false),
  STUCK_ENVELOPE_MINUTES: z.coerce.number().int().min(5).max(10_080).default(30),
  ORPHAN_SWEEP_INTERVAL_HOURS: z.coerce.number().min(0).max(720).default(24),
  ORPHAN_SWEEP_GRACE_HOURS: z.coerce.number().min(1).max(8_760).default(24),
  ORPHAN_SWEEP_DRY_RUN: bool01.default(true),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v, ctx) => {
      try {
        return parseTrustProxy(v)
      } catch (err) {
        ctx.addIssue({ code: 'custom', message: (err as Error).message })
        return z.NEVER
      }
    }),
  RATE_LIMIT: z.enum(['on', 'off']).default('on'),
  STATE_STORE: z.enum(['memory', 'db']).optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  WEBHOOKS_ALLOW_PRIVATE: bool01.default(false),
})

export type LogLevel = z.infer<typeof envSchema>['LOG_LEVEL']

export interface Config {
  nodeEnv: 'development' | 'test' | 'production'
  isProduction: boolean
  version: string
  port: number
  host: string
  webPort: number
  appUrl: string
  /** Origin of appUrl (scheme://host:port), for CSRF Origin checks. */
  appOrigin: string
  /** Cookies get the Secure flag when APP_URL is https. */
  secureCookies: boolean
  repoRoot: string
  dataDir: string
  databaseUrl: string
  /** Auth token for a remote libsql/Turso DATABASE_URL (DATABASE_AUTH_TOKEN or TURSO_AUTH_TOKEN). Secret: never log. */
  databaseAuthToken: string | null
  dbAutoPush: boolean
  /** Production: apply migrations when the server boots. Off on Vercel, where the build applies them (apps/server/vercel-build.mjs). */
  migrateOnBoot: boolean
  /** Running as a Vercel Function (VERCEL set): no persistent disk, background jobs run from Vercel Schedules. */
  onVercel: boolean
  storageDriver: 'fs' | 'blob'
  /** Private Vercel Blob store token (STORAGE_DRIVER=blob). Secret: never log. */
  blobReadWriteToken: string | null
  mailDriver: 'outbox' | 'smtp' | 'console' | 'resend'
  smtpUrl: string | null
  /** Resend API key (MAIL_DRIVER=resend; the Vercel Resend integration sets RESEND_API_KEY). Secret: never log. */
  resendApiKey: string | null
  mailFrom: string
  mode: 'selfhost' | 'cloud'
  licenseKey: string | null
  licensePublicKey: string | null
  /** Self-host: operator setup token that lets a signup claim the first instance administrator (task #94). */
  adminBootstrapToken: string | null
  maxUploadBytes: number
  envelopeDefaultExpiryDays: number
  signerDownloadDays: number
  /** Days before a retention purge that the sender is emailed (0 = no warning). modules/retention */
  retentionWarningDays: number
  /** The retention job only reports what it would do (no mail, no purge). */
  retentionDryRun: boolean
  /** An envelope whose signers all signed this long ago but that is still not completed is reported stuck (modules/ops). */
  stuckEnvelopeMinutes: number
  /** How often the orphan blob sweep runs; 0 = never on a schedule (POST /api/admin/orphan-sweep still works). */
  orphanSweepIntervalHours: number
  /** Blobs younger than this are never swept (covers uploads and completion renders not yet recorded in the DB). */
  orphanSweepGraceHours: number
  /** The scheduled orphan sweep only logs what it would delete. */
  orphanSweepDryRun: boolean
  sessionTtlDays: number
  /** Which X-Forwarded-For hops to believe (null: none, use the socket address). See platform/proxy.ts. */
  trustProxy: TrustProxy
  rateLimit: boolean
  /** Where sign-relay pairs and rate-limit counters live: 'db' when several instances serve requests (Vercel), else 'memory'. */
  stateStore: 'memory' | 'db'
  logLevel: LogLevel
  /** Self-host only: let webhooks reach private/loopback addresses (SSRF guard off). Never in cloud mode. */
  webhooksAllowPrivate: boolean
  /** Directory of the built web app served in production (apps/web/dist). */
  webDistDir: string
}

export class ConfigError extends Error {
  override name = 'ConfigError'
}

/** Treat empty strings as unset so `FOO=` in .env means "default". */
function clean(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''))
}

/**
 * Vercel (task: one-project deployment): the platform's own variables stand in for Quillsign's when those are unset:
 * TURSO_DATABASE_URL/TURSO_AUTH_TOKEN (Turso via the Marketplace) for DATABASE_URL/DATABASE_AUTH_TOKEN, the
 * deployment's URL for APP_URL, scratch space under /tmp for DATA_DIR, production + cloud mode, one trusted proxy hop.
 */
function vercelDefaults(env: Record<string, string>): Record<string, string> {
  if (!env.VERCEL) return env
  const host = env.VERCEL_ENV === 'production' ? (env.VERCEL_PROJECT_PRODUCTION_URL ?? env.VERCEL_URL) : env.VERCEL_URL
  const defaults: Record<string, string | undefined> = {
    DATABASE_URL: env.TURSO_DATABASE_URL,
    DATABASE_AUTH_TOKEN: env.TURSO_AUTH_TOKEN,
    APP_URL: host ? `https://${host}` : undefined,
    DATA_DIR: '/tmp/quillsign',
    NODE_ENV: 'production',
    QUILLSIGN_MODE: 'cloud',
    TRUST_PROXY: '1',
    // Until a mail provider is configured, log mail (incl. signing links) to the function logs instead of failing boot.
    MAIL_DRIVER: env.RESEND_API_KEY || env.SMTP_URL ? undefined : 'console',
  }
  const out = { ...env }
  for (const [k, v] of Object.entries(defaults)) if (out[k] === undefined && v !== undefined) out[k] = v
  return out
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const parsed = envSchema.safeParse(vercelDefaults(clean(env)))
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`)
    throw new ConfigError(`Invalid Quillsign configuration:\n${lines.join('\n')}`)
  }
  const e = parsed.data
  const isProduction = e.NODE_ENV === 'production'
  const repoRoot = findRepoRoot()
  const dataDir = path.resolve(repoRoot, e.DATA_DIR ?? path.join('.data', 'default'))
  const appUrl = (e.APP_URL ?? `http://localhost:${isProduction ? e.PORT : e.WEB_PORT}`).replace(/\/+$/, '')
  // An unset MAIL_DRIVER picks resend when RESEND_API_KEY is present (never under NODE_ENV=test).
  const mailDriver = e.MAIL_DRIVER ?? (e.RESEND_API_KEY && e.NODE_ENV !== 'test' ? 'resend' : isProduction ? 'smtp' : 'outbox')

  if (e.STORAGE_DRIVER === 'blob' && !e.BLOB_READ_WRITE_TOKEN) {
    throw new ConfigError('Invalid Quillsign configuration:\n  - BLOB_READ_WRITE_TOKEN is required when STORAGE_DRIVER=blob (connect a private Vercel Blob store, or use STORAGE_DRIVER=fs).')
  }
  if (mailDriver === 'resend' && !e.RESEND_API_KEY) {
    throw new ConfigError('Invalid Quillsign configuration:\n  - RESEND_API_KEY is required when MAIL_DRIVER=resend.')
  }

  if (mailDriver === 'smtp' && !e.SMTP_URL) {
    throw new ConfigError('Invalid Quillsign configuration:\n  - SMTP_URL is required when MAIL_DRIVER=smtp (set MAIL_DRIVER=console to log emails instead).')
  }
  if (e.QUILLSIGN_MODE === 'cloud' && e.WEBHOOKS_ALLOW_PRIVATE) {
    throw new ConfigError('Invalid Quillsign configuration:\n  - WEBHOOKS_ALLOW_PRIVATE is not allowed when QUILLSIGN_MODE=cloud.')
  }
  if (isProduction && e.RATE_LIMIT === 'off') {
    throw new ConfigError('Invalid Quillsign configuration:\n  - RATE_LIMIT=off is not allowed when NODE_ENV=production.')
  }

  const config: Config = {
    nodeEnv: e.NODE_ENV,
    isProduction,
    version: process.env.npm_package_version ?? '0.1.0',
    port: e.PORT,
    host: e.HOST ?? (isProduction ? '0.0.0.0' : '127.0.0.1'),
    webPort: e.WEB_PORT,
    appUrl,
    appOrigin: new URL(appUrl).origin,
    secureCookies: appUrl.startsWith('https:'),
    repoRoot,
    dataDir,
    databaseUrl: e.DATABASE_URL ?? `file:${path.join(dataDir, 'quillsign.db')}`,
    databaseAuthToken: e.DATABASE_AUTH_TOKEN ?? null,
    dbAutoPush: e.DB_AUTO_PUSH ?? !isProduction,
    migrateOnBoot: e.DB_MIGRATE_ON_BOOT ?? !env.VERCEL,
    onVercel: Boolean(env.VERCEL),
    storageDriver: e.STORAGE_DRIVER,
    blobReadWriteToken: e.BLOB_READ_WRITE_TOKEN ?? null,
    mailDriver,
    smtpUrl: e.SMTP_URL ?? null,
    resendApiKey: e.RESEND_API_KEY ?? null,
    // Resend's shared sender works before a domain is verified; switch MAIL_FROM once signqill.com is set up.
    mailFrom: e.MAIL_FROM ?? (mailDriver === 'resend' ? 'Quillsign <onboarding@resend.dev>' : 'Quillsign <no-reply@localhost>'),
    mode: e.QUILLSIGN_MODE,
    licenseKey: e.QUILLSIGN_LICENSE_KEY ?? null,
    licensePublicKey: isProduction ? null : (e.QUILLSIGN_LICENSE_PUBLIC_KEY ?? null),
    adminBootstrapToken: e.ADMIN_BOOTSTRAP_TOKEN ?? null,
    maxUploadBytes: Math.round(e.MAX_UPLOAD_MB * 1024 * 1024),
    envelopeDefaultExpiryDays: e.ENVELOPE_DEFAULT_EXPIRY_DAYS,
    signerDownloadDays: e.SIGNER_DOWNLOAD_DAYS,
    retentionWarningDays: e.RETENTION_WARNING_DAYS,
    retentionDryRun: e.RETENTION_DRY_RUN,
    stuckEnvelopeMinutes: e.STUCK_ENVELOPE_MINUTES,
    orphanSweepIntervalHours: e.ORPHAN_SWEEP_INTERVAL_HOURS,
    orphanSweepGraceHours: e.ORPHAN_SWEEP_GRACE_HOURS,
    orphanSweepDryRun: e.ORPHAN_SWEEP_DRY_RUN,
    sessionTtlDays: e.SESSION_TTL_DAYS,
    trustProxy: e.TRUST_PROXY,
    rateLimit: e.RATE_LIMIT === 'on',
    stateStore: e.STATE_STORE ?? (env.VERCEL ? 'db' : 'memory'),
    logLevel: e.LOG_LEVEL,
    webhooksAllowPrivate: e.WEBHOOKS_ALLOW_PRIVATE,
    webDistDir: path.join(repoRoot, 'apps', 'web', 'dist'),
  }
  return { ...config, ...overrides }
}
