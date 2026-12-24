import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import { createApp } from '../app'
import { loadConfig, type Config } from '../platform/config'
import type { AppEnv, Deps } from '../platform/context'
import { buildDeps } from '../platform/deps'
import { silentLogger } from '../platform/logger'
import { readOutbox, type OutboxRecord } from '../platform/mail/index'
import type { MailKind } from '../platform/mail/index'
import type { QuillsignPlugin } from '../platform/plugin-api'

// Server integration test harness (docs/ARCHITECTURE.md §13). Drive the app with app.request(); no ports.

export interface FakeClock {
  (): Date
  set(date: Date | string): void
  advance(ms: number): void
}

export function fakeClock(start: Date | string = '2026-12-24T10:00:00.000Z'): FakeClock {
  let now = new Date(start).getTime()
  const clock = (() => new Date(now)) as FakeClock
  clock.set = (d) => void (now = new Date(d).getTime())
  clock.advance = (ms) => void (now += ms)
  return clock
}

export interface TestApp {
  app: Hono<AppEnv>
  deps: Deps
  clock: FakeClock
  dataDir: string
  config: Config
  /** app.request with the APP_URL origin, so CSRF Origin checks pass by default. */
  request(path: string, init?: RequestInit): Promise<Response>
  outbox(filter?: { kind?: MailKind; to?: string }): Promise<OutboxRecord[]>
  close(): Promise<void>
}

/** A fresh app on a temp DATA_DIR with a file: libsql DB (schema pushed), outbox mailer, fake clock, no rate limits. */
export async function createTestApp(
  overrides: Partial<Config> = {},
  opts: { plugins?: QuillsignPlugin[]; clockStart?: Date | string } = {},
): Promise<TestApp> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-test-'))
  const config = loadConfig(
    { NODE_ENV: 'test', RATE_LIMIT: 'off', MAIL_DRIVER: 'outbox', APP_URL: 'http://localhost:5173', DATA_DIR: dataDir },
    { dbAutoPush: true, ...overrides },
  )
  const clock = fakeClock(opts.clockStart)
  const { deps, dbHandle } = await buildDeps(config, silentLogger, { clock, plugins: opts.plugins })
  const app = await createApp(deps, { plugins: opts.plugins })
  return {
    app,
    deps,
    clock,
    dataDir,
    config,
    request: (p, init = {}) => {
      const headers = new Headers(init.headers)
      if (!headers.has('origin')) headers.set('origin', config.appOrigin)
      return Promise.resolve(app.request(p, { ...init, headers }))
    },
    outbox: (filter) => readOutbox(dataDir, filter),
    close: async () => {
      dbHandle.close()
      await rm(dataDir, { recursive: true, force: true })
    },
  }
}

/** Minimal cookie jar: collects Set-Cookie from responses and sends them back. */
export class CookieJar {
  private readonly cookies = new Map<string, string>()

  store(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';')
      const eq = pair?.indexOf('=') ?? -1
      if (!pair || eq < 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (value === '' || /max-age=0/i.test(line)) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    return res
  }

  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  get(name: string) {
    return this.cookies.get(name)
  }
}

export { readOutbox }
export type { OutboxRecord }
export { seedUser, type SeededUser } from './seed'
/** Retention (task #100): seed finished envelopes with real blobs; run the retention job directly. */
export { seedFinishedEnvelope, type SeededEnvelope } from './envelopes'
export { runRetention } from '../modules/retention/job'
