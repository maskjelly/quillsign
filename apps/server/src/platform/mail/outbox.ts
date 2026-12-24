import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Mailer, MailKind, MailMessage } from './index'

/** What the outbox JSON contains: the whole message, attachments as metadata only. */
export type OutboxRecord = Omit<MailMessage, 'attachments'> & {
  id: string
  sentAt: string
  from: string
  attachments: { filename: string; contentType: string; size: number }[]
}

/**
 * Dev/test mailer: writes `${DATA_DIR}/outbox/<ISO-time>-<id>.json` (+ sibling .html for eyeballing).
 * Tests and agents read signing links from `meta.links`, never from the HTML.
 * The files hold live bearer links (signing, password reset), so the directory is owner-only (0700)
 * and every file is created 0600, regardless of the process umask.
 */
export function createOutboxMailer(dataDir: string, from: string, clock: () => Date = () => new Date()): Mailer {
  const dir = path.join(dataDir, 'outbox')
  return {
    async send(msg) {
      await ensurePrivateDir(dir)
      const id = randomUUID()
      const sentAt = clock().toISOString()
      const record: OutboxRecord = {
        ...msg,
        id,
        sentAt,
        from,
        attachments: (msg.attachments ?? []).map((a) => ({ filename: a.filename, contentType: a.contentType, size: a.content.byteLength })),
      }
      const name = `${sentAt.replace(/[:.]/g, '-')}-${id}`
      await writePrivate(path.join(dir, `${name}.json`), JSON.stringify(record, null, 2))
      await writePrivate(path.join(dir, `${name}.html`), msg.html)
    },
  }
}

/** Create the outbox owner-only, and tighten it if an earlier version left it with host-default permissions. */
async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
}

/** `mode` only applies on creation (the umask can only narrow it), so refuse to reuse an existing file. */
async function writePrivate(file: string, data: string): Promise<void> {
  await writeFile(file, data, { mode: 0o600, flag: 'wx' })
}

/** Read outbox messages, oldest first, optionally filtered by kind and/or recipient address. */
export async function readOutbox(dataDir: string, filter: { kind?: MailKind; to?: string } = {}): Promise<OutboxRecord[]> {
  const dir = path.join(dataDir, 'outbox')
  let files: string[]
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort()
  } catch {
    return []
  }
  const records = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), 'utf8')) as OutboxRecord))
  return records.filter(
    (r) => (!filter.kind || r.meta.kind === filter.kind) && (!filter.to || r.to.toLowerCase() === filter.to.toLowerCase()),
  )
}
