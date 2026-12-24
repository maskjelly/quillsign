import type { Hono } from 'hono'
import { createApp } from '../app'
import { loadConfig, type Config } from '../platform/config'
import type { AppEnv, Deps } from '../platform/context'
import { buildDeps } from '../platform/deps'
import { createLogger } from '../platform/logger'
import { loadPlugins } from '../platform/plugins'
import { registerCoreJobs } from '../register-jobs'

// Vercel Functions bootstrap (docs/DEPLOY-VERCEL.md): one lazily built app per function instance. Fluid Compute
// reuses the instance across requests, so config, plugins, the Turso client and the Hono app are built once.
// Migrations are applied by the build (apps/server/vercel-build.mjs), never here (config.migrateOnBoot is off on Vercel).

export interface Booted {
  config: Config
  deps: Deps
  app: Hono<AppEnv>
}

let booting: Promise<Booted> | null = null

export function boot(opts: { webDistDir?: string } = {}): Promise<Booted> {
  booting ??= (async () => {
    const config = loadConfig(process.env, opts.webDistDir ? { webDistDir: opts.webDistDir } : {})
    const log = createLogger(config.logLevel, { service: 'quillsign', runtime: 'vercel' })
    const plugins = await loadPlugins(log)
    const { deps } = await buildDeps(config, log, { plugins })
    // Static assets and the SPA are served by Vercel; the function only sees /api/* and /sign/:token (the signer
    // page needs its per-session frame-ancestors CSP), which mountWebApp answers with index.html.
    const app = await createApp(deps, { plugins, serveWeb: Boolean(opts.webDistDir) })
    registerCoreJobs(config)
    return { config, deps, app }
  })().catch((err) => {
    booting = null // retry on the next request instead of caching a failed boot
    throw err
  })
  return booting
}

/** waitUntil without a dependency: Vercel's request context (what @vercel/functions waitUntil uses). */
export function waitUntil(p: Promise<unknown>): void {
  const ctx = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } } | undefined>)[
    Symbol.for('@vercel/request-context')
  ]
  const fn = ctx?.get?.()?.waitUntil
  if (fn) fn(p)
  else void p
}
