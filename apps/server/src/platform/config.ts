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
  DB_AUTO_PUSH: bool01.optional(),
  STORAGE_DRIVER: z.enum(['fs']).default('fs'),
  MAIL_DRIVER: z.enum(['outbox', 'smtp', 'console']).optional(),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().min(3).default('Quillsign <no-reply@localhost>'),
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
  dbAutoPush: boolean
  storageDriver: 'fs'
  mailDriver: 'outbox' | 'smtp' | 'console'
  smtpUrl: string | null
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const parsed = envSchema.safeParse(clean(env))
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`)
    throw new ConfigError(`Invalid Quillsign configuration:\n${lines.join('\n')}`)
  }
  const e = parsed.data
  const isProduction = e.NODE_ENV === 'production'
  const repoRoot = findRepoRoot()
  const dataDir = path.resolve(repoRoot, e.DATA_DIR ?? path.join('.data', 'default'))
  const appUrl = (e.APP_URL ?? `http://localhost:${isProduction ? e.PORT : e.WEB_PORT}`).replace(/\/+$/, '')
  const mailDriver = e.MAIL_DRIVER ?? (isProduction ? 'smtp' : 'outbox')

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
    dbAutoPush: e.DB_AUTO_PUSH ?? !isProduction,
    storageDriver: e.STORAGE_DRIVER,
    mailDriver,
    smtpUrl: e.SMTP_URL ?? null,
    mailFrom: e.MAIL_FROM,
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
    logLevel: e.LOG_LEVEL,
    webhooksAllowPrivate: e.WEBHOOKS_ALLOW_PRIVATE,
    webDistDir: path.join(repoRoot, 'apps', 'web', 'dist'),
  }
  return { ...config, ...overrides }
}
