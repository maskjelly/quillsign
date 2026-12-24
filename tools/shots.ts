// Screenshot files + board records for the swarm (PROTOCOL.md §7): .swarm/screenshots/<NN>-<slug>.png
// and a row in the board's screenshots table. Shared by tools/screenshot.mjs and the e2e `shoot` fixture.
// Erasable TypeScript + Node built-ins only (loaded by Node type stripping).
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const shotsDir = path.join(repoRoot, '.swarm', 'screenshots')
const boardDb = path.join(repoRoot, '.swarm', 'board.db')

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page'
}

function usedNumbers(): number[] {
  return readdirSync(shotsDir)
    .map((f) => /^\.?(\d+)[-.]/.exec(f)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
}

/**
 * Reserve the next free number and return { file, release }. Safe across concurrent agents: the number is
 * claimed by exclusively creating a hidden .<NN>.reserve marker, which release() removes once the PNG exists.
 */
export function reserveShotPath(slug: string): { file: string; release(): void } {
  mkdirSync(shotsDir, { recursive: true })
  for (let attempt = 0; attempt < 50; attempt++) {
    const n = Math.max(0, ...usedNumbers()) + 1
    const nn = String(n).padStart(2, '0')
    const marker = path.join(shotsDir, `.${nn}.reserve`)
    try {
      closeSync(openSync(marker, 'wx'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw err
    }
    return { file: path.join(shotsDir, `${nn}-${slugify(slug)}.png`), release: () => rmSync(marker, { force: true }) }
  }
  throw new Error('could not reserve a screenshot number')
}

/** Insert a row into the board's screenshots table. Returns false when there is no board. */
export function recordShot(file: string, caption: string, author: string, taskId?: number | null): boolean {
  if (!existsSync(boardDb)) return false
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`
  const task = typeof taskId === 'number' && Number.isFinite(taskId) ? String(taskId) : 'NULL'
  const sql = `INSERT INTO screenshots(path, caption, author, task_id) VALUES(${q(file)}, ${q(caption)}, ${q(author)}, ${task})`
  execFileSync('sqlite3', ['-cmd', '.timeout 15000', boardDb, sql])
  return true
}

/** Board author / task for screenshots: $SWARM_AGENT and $SWARM_TASK. */
export function shotOwner(): { author: string; taskId: number | null } {
  const task = Number(process.env.SWARM_TASK)
  return { author: process.env.SWARM_AGENT || 'unknown', taskId: Number.isFinite(task) && task > 0 ? task : null }
}
