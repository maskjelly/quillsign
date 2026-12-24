import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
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
 */
export function createOutboxMailer(dataDir: string, from: string, clock: () => Date = () => new Date()): Mailer {
  const dir = path.join(dataDir, 'outbox')
  return {
    async send(msg) {
      await mkdir(dir, { recursive: true })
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
      await writeFile(path.join(dir, `${name}.json`), JSON.stringify(record, null, 2))
      await writeFile(path.join(dir, `${name}.html`), msg.html)
    },
  }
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
