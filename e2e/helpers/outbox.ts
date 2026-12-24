// Dev outbox reader (decision arch:adapters): the server's outbox mailer writes
// <DATA_DIR>/outbox/<iso>-<id>.json per mail. Tests read links from meta.links, never from the HTML.
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { requireDataDir } from './instance.ts'

/** Mirrors apps/server/src/platform/mail (MailKind, OutboxRecord); e2e talks to the server only over HTTP + files. */
export type MailKind =
  | 'sign_request' | 'reminder' | 'completed' | 'declined' | 'voided' | 'expired' | 'password_reset'
  | 'verify_email' | 'corrected'

export interface OutboxMail {
  id: string
  sentAt: string
  from: string
  to: string
  subject: string
  text: string
  html: string
  attachments: { filename: string; contentType: string; size: number }[]
  meta: { kind: MailKind; envelopeId?: string; recipientId?: string; userId?: string; links: Record<string, string> }
}

export interface MailFilter {
  kind?: MailKind
  /** Recipient address (case-insensitive). */
  to?: string
  envelopeId?: string
  recipientId?: string
  /** Only mails with sentAt strictly after this time (ISO string or Date). */
  after?: string | Date
  /** Server DATA_DIR; default: this run's (E2E_DATA_DIR). */
  dataDir?: string
}

/** All matching outbox mails, oldest first. */
export async function readOutbox(filter: MailFilter = {}): Promise<OutboxMail[]> {
  const dir = path.join(requireDataDir(filter.dataDir), 'outbox')
  let files: string[]
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const mails: OutboxMail[] = []
  for (const f of files) {
    try {
      mails.push(JSON.parse(await readFile(path.join(dir, f), 'utf8')) as OutboxMail)
    } catch {
      // A mail being written right now; the next poll sees it whole.
    }
  }
  const after = filter.after === undefined ? null : new Date(filter.after).getTime()
  return mails
    .filter(
      (m) =>
        (!filter.kind || m.meta.kind === filter.kind) &&
        (!filter.to || m.to.toLowerCase() === filter.to.toLowerCase()) &&
        (!filter.envelopeId || m.meta.envelopeId === filter.envelopeId) &&
        (!filter.recipientId || m.meta.recipientId === filter.recipientId) &&
        (after === null || new Date(m.sentAt).getTime() > after),
    )
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id))
}

/** Poll until at least one mail matches; returns the newest match. */
export async function waitForMail(filter: MailFilter & { timeout?: number } = {}): Promise<OutboxMail> {
  const deadline = Date.now() + (filter.timeout ?? 10_000)
  for (;;) {
    const mails = await readOutbox(filter)
    const last = mails.at(-1)
    if (last) return last
    if (Date.now() > deadline) {
      const { dataDir: _d, timeout: _t, ...shown } = filter
      throw new Error(`no outbox mail matching ${JSON.stringify(shown)} within ${filter.timeout ?? 10_000} ms`)
    }
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** The newest `sign_request` link (APP_URL/sign/<token>) sent to `to`. */
export async function signingLink(to: string, filter: Omit<MailFilter, 'to' | 'kind'> & { kind?: MailKind; timeout?: number } = {}) {
  const mail = await waitForMail({ kind: 'sign_request', ...filter, to })
  const link = mail.meta.links.sign
  if (!link) throw new Error(`mail ${mail.id} (${mail.meta.kind}) has no meta.links.sign: ${JSON.stringify(mail.meta.links)}`)
  return link
}

/** The signer token from a /sign/<token> link (for /api/sign/:token calls). */
export function tokenFromLink(link: string): string {
  const m = /\/sign\/([A-Za-z0-9_-]+)\/?$/.exec(new URL(link).pathname)
  if (!m?.[1]) throw new Error(`not a signing link: ${link}`)
  return m[1]
}

/** A link path relative to the app origin (for page.goto with baseURL). */
export function pathOf(link: string): string {
  const u = new URL(link)
  return u.pathname + u.search
}
