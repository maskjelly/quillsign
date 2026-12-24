// Isolated Quillsign instances for e2e tests and screenshots (docs/TESTING.md).
//
// Every instance gets its own free port and its own temp run dir:
//   <tmp>/quillsign-e2e-XXXX/
//     app/        snapshot of apps/server/dist + apps/web/dist (so a concurrent rebuild by another
//                 agent cannot swap files under a running test)
//     data/       DATA_DIR (SQLite DB, stored files, outbox/)
//     server.log  server stdout + stderr
//     instance.json
// The build is refreshed first when sources are newer than dist (E2E_BUILD=auto|always|never),
// serialized across processes with a lock dir in e2e/.cache/.
//
// Imported by e2e/global-setup.ts (Playwright) and tools/screenshot.mjs (Node type stripping), so
// keep this file to erasable TypeScript and Node built-ins only.
import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process'
import {
  closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export type BuildMode = 'auto' | 'always' | 'never'

export interface Instance {
  baseURL: string
  port: number
  runDir: string
  dataDir: string
  logFile: string
  pid: number
  stop(): Promise<void>
}

export interface StartOptions {
  /** Port to listen on; default: a free port chosen by the OS. */
  port?: number
  /** Use this DATA_DIR instead of <runDir>/data (it is never deleted). */
  dataDir?: string
  /** Default: process.env.E2E_BUILD or 'auto'. */
  build?: BuildMode
  /** Keep the run dir after stop() (default: process.env.E2E_KEEP === '1'). */
  keep?: boolean
  /** Extra server env (wins over the defaults below). E2E_SERVER_<NAME>=v in process.env is passed as <NAME>=v. */
  env?: Record<string, string>
  log?: (msg: string) => void
}

const BUILD_INPUTS = [
  'apps/web/src', 'apps/web/public', 'apps/web/index.html', 'apps/web/vite.config.ts', 'apps/web/package.json',
  'apps/server/src', 'apps/server/build.mjs', 'apps/server/package.json',
  'packages/core/src', 'packages/core/assets', 'packages/core/package.json',
  'ee/server/src', 'ee/web/src',
]
const BUILD_OUTPUTS = ['apps/server/dist/main.js', 'apps/web/dist/index.html']
const LOCK_DIR = path.join(repoRoot, 'e2e', '.cache', 'build.lock')
/** Env passed through to the server; everything else (PORT, DATA_DIR, .env values…) is dropped. */
const PASSTHROUGH_ENV = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'TZ', 'LANG', 'LC_ALL', 'SystemRoot']

// ---------------------------------------------------------------- ports

/** A free TCP port on 127.0.0.1, synchronously (for Playwright config files). */
export function freePortSync(): number {
  const script =
    "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"
  const port = Number(execFileSync(process.execPath, ['--input-type=commonjs', '-e', script], { encoding: 'utf8' }))
  if (!Number.isInteger(port) || port <= 0) throw new Error('could not find a free port')
  return port
}

// ---------------------------------------------------------------- build

function newestMtime(p: string): number {
  let st
  try {
    st = statSync(p)
  } catch {
    return 0
  }
  if (!st.isDirectory()) return st.mtimeMs
  let newest = st.mtimeMs
  for (const entry of readdirSync(p, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)) continue
    newest = Math.max(newest, newestMtime(path.join(p, entry.name)))
  }
  return newest
}

/** Whether apps/server/dist and apps/web/dist exist and are newer than every build input. */
export function buildStatus(): { fresh: boolean; reason: string } {
  const outs = BUILD_OUTPUTS.map((o) => path.join(repoRoot, o))
  const missing = outs.find((o) => !existsSync(o))
  if (missing) return { fresh: false, reason: `${path.relative(repoRoot, missing)} is missing` }
  const builtAt = Math.min(...outs.map((o) => statSync(o).mtimeMs))
  const changed = BUILD_INPUTS.find((i) => newestMtime(path.join(repoRoot, i)) > builtAt)
  return changed ? { fresh: false, reason: `${changed} changed since the last build` } : { fresh: true, reason: 'dist is up to date' }
}

function runBuild(log: (m: string) => void) {
  log('building server + web (pnpm build)…')
  const started = Date.now()
  const res = spawnSync('pnpm', ['--filter', '@quillsign/server', '--filter', '@quillsign/web', 'build'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (res.status !== 0) {
    const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim().split('\n').slice(-40).join('\n')
    throw new Error(
      `pnpm build failed (exit ${res.status ?? res.signal}). Fix the build, or set E2E_BUILD=never to test the existing dist.\n${out}`,
    )
  }
  log(`build done in ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

function pidAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function lockIsStale(): boolean {
  try {
    const owner = JSON.parse(readFileSync(path.join(LOCK_DIR, 'owner.json'), 'utf8')) as { pid: number }
    return !pidAlive(owner.pid)
  } catch {
    // owner.json not written yet: only stale if the dir is old.
    try {
      return Date.now() - statSync(LOCK_DIR).mtimeMs > 30_000
    } catch {
      return true
    }
  }
}

/** Run fn holding the cross-process build lock (e2e/.cache/build.lock). */
export async function withBuildLock<T>(fn: () => T | Promise<T>, log: (m: string) => void = () => {}): Promise<T> {
  mkdirSync(path.dirname(LOCK_DIR), { recursive: true })
  const deadline = Date.now() + 15 * 60_000
  let announced = false
  for (;;) {
    try {
      mkdirSync(LOCK_DIR)
      writeFileSync(path.join(LOCK_DIR, 'owner.json'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }))
      break
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      if (lockIsStale()) {
        rmSync(LOCK_DIR, { recursive: true, force: true })
        continue
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${LOCK_DIR} (delete it if no e2e run is active)`)
      if (!announced) log('waiting for another e2e run to finish building…')
      announced = true
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  try {
    return await fn()
  } finally {
    rmSync(LOCK_DIR, { recursive: true, force: true })
  }
}

/** Build if needed (per mode), then copy the build into <runDir>/app. Returns the snapshot's server entry. */
export async function snapshotBuild(runDir: string, mode: BuildMode, log: (m: string) => void): Promise<string> {
  return withBuildLock(() => {
    const status = buildStatus()
    if (mode === 'always' || (mode === 'auto' && !status.fresh)) {
      if (mode === 'auto') log(`rebuild needed: ${status.reason}`)
      runBuild(log)
    } else if (!status.fresh) {
      if (BUILD_OUTPUTS.some((o) => !existsSync(path.join(repoRoot, o)))) {
        throw new Error(`E2E_BUILD=never but ${status.reason}. Run pnpm build first.`)
      }
      log(`warning: E2E_BUILD=never and ${status.reason}; testing the existing dist`)
    }
    const app = path.join(runDir, 'app')
    const server = path.join(app, 'apps', 'server')
    cpSync(path.join(repoRoot, 'apps/server/dist'), path.join(server, 'dist'), { recursive: true })
    cpSync(path.join(repoRoot, 'apps/server/package.json'), path.join(server, 'package.json'))
    // Externals (@libsql/client, drizzle-kit, nodemailer) resolve through the real node_modules.
    symlinkSync(path.join(repoRoot, 'apps/server/node_modules'), path.join(server, 'node_modules'), 'dir')
    cpSync(path.join(repoRoot, 'apps/web/dist'), path.join(app, 'apps', 'web', 'dist'), { recursive: true })
    // The server finds its "repo root" (and so apps/web/dist) by walking up to pnpm-workspace.yaml.
    writeFileSync(path.join(app, 'pnpm-workspace.yaml'), '# Quillsign e2e snapshot (tools/instance.ts)\npackages: []\n')
    return path.join(server, 'dist', 'main.js')
  }, log)
}

// ---------------------------------------------------------------- server

function serverEnv(port: number, baseURL: string, dataDir: string, extra: Record<string, string>) {
  const env: Record<string, string> = {}
  for (const k of PASSTHROUGH_ENV) if (process.env[k]) env[k] = process.env[k]
  Object.assign(env, {
    NODE_ENV: 'test',
    PORT: String(port),
    HOST: '127.0.0.1',
    APP_URL: baseURL,
    DATA_DIR: dataDir,
    DB_AUTO_PUSH: '1',
    MAIL_DRIVER: 'outbox',
    RATE_LIMIT: 'off',
    LOG_LEVEL: 'warn',
  })
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('E2E_SERVER_') && v !== undefined) env[k.slice('E2E_SERVER_'.length)] = v
  }
  return Object.assign(env, extra)
}

function tail(file: string, lines = 40) {
  try {
    return readFileSync(file, 'utf8').trim().split('\n').slice(-lines).join('\n')
  } catch {
    return '(no server log)'
  }
}

async function waitForHealth(url: string, child: ChildProcess, logFile: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`server exited early (${child.exitCode ?? child.signalCode}). Log ${logFile}:\n${tail(logFile)}`)
    }
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`server did not become healthy within ${timeoutMs} ms. Log ${logFile}:\n${tail(logFile)}`)
}

function waitForExit(child: ChildProcess, ms: number) {
  return new Promise<boolean>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(true)
    const t = setTimeout(() => resolve(false), ms)
    child.once('exit', () => {
      clearTimeout(t)
      resolve(true)
    })
  })
}

/** Build if stale, snapshot, and start the production server on its own port + DATA_DIR. */
export async function startInstance(opts: StartOptions = {}): Promise<Instance> {
  const log = opts.log ?? ((m: string) => console.log(`[e2e] ${m}`))
  const mode = (opts.build ?? process.env.E2E_BUILD ?? 'auto') as BuildMode
  if (!['auto', 'always', 'never'].includes(mode)) throw new Error(`E2E_BUILD must be auto, always or never (got ${mode})`)
  const keep = opts.keep ?? process.env.E2E_KEEP === '1'
  const port = opts.port ?? freePortSync()
  const baseURL = `http://127.0.0.1:${port}`
  const runDir = mkdtempSync(path.join(os.tmpdir(), 'quillsign-e2e-'))
  const dataDir = opts.dataDir ? path.resolve(repoRoot, opts.dataDir) : path.join(runDir, 'data')
  mkdirSync(dataDir, { recursive: true })
  const logFile = path.join(runDir, 'server.log')

  let child: ChildProcess | undefined
  const cleanup = () => {
    if (child && child.exitCode === null) child.kill('SIGKILL')
  }
  try {
    const entry = await snapshotBuild(runDir, mode, log)
    const fd = openSync(logFile, 'a')
    child = spawn(process.execPath, ['--enable-source-maps', entry], {
      cwd: path.join(runDir, 'app'),
      env: serverEnv(port, baseURL, dataDir, opts.env ?? {}),
      stdio: ['ignore', fd, fd],
    })
    closeSync(fd)
    process.once('exit', cleanup)
    await waitForHealth(`${baseURL}/api/health`, child, logFile, 60_000)
  } catch (err) {
    cleanup()
    if (!keep) rmSync(runDir, { recursive: true, force: true })
    throw err
  }

  const proc = child
  writeFileSync(
    path.join(runDir, 'instance.json'),
    JSON.stringify({ pid: proc.pid, port, baseURL, dataDir, logFile, startedAt: new Date().toISOString() }, null, 2),
  )
  log(`instance up at ${baseURL} (DATA_DIR ${dataDir})`)

  return {
    baseURL,
    port,
    runDir,
    dataDir,
    logFile,
    pid: proc.pid ?? -1,
    async stop() {
      process.removeListener('exit', cleanup)
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill('SIGTERM')
        if (!(await waitForExit(proc, 5000))) {
          proc.kill('SIGKILL')
          await waitForExit(proc, 2000)
        }
      }
      if (keep) log(`kept ${runDir} (E2E_KEEP=1)`)
      else rmSync(runDir, { recursive: true, force: true })
    },
  }
}
