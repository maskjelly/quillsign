import type { Deps } from '../../platform/context'
import { renderEmail } from '../notifications/layout'

// Retention warning (task #100): one digest per sender per run, listing the envelopes whose stored files
// will be deleted. Every URL is also in meta.links (tests never parse HTML). Never throws.

export interface WarningItem { envelopeId: string; title: string; purgeAfter: Date }

const MAX_LISTED = 25

const day = (d: Date) => d.toISOString().slice(0, 10)

export async function sendRetentionWarning(
  deps: Pick<Deps, 'mailer' | 'log' | 'config'>,
  input: { to: { userId: string; name: string; email: string }; items: WarningItem[] },
): Promise<boolean> {
  const items = [...input.items].sort((a, b) => a.purgeAfter.getTime() - b.purgeAfter.getTime())
  const first = items[0]
  if (!first) return true
  const appUrl = deps.config.appUrl
  const links: Record<string, string> = { dashboard: `${appUrl}/dashboard` }
  const lines = items.slice(0, MAX_LISTED).map((it) => {
    const url = `${appUrl}/envelopes/${encodeURIComponent(it.envelopeId)}`
    links[`envelope:${it.envelopeId}`] = url
    return `• "${it.title}": files deleted on or after ${day(it.purgeAfter)} (UTC). ${url}`
  })
  if (items.length > MAX_LISTED) lines.push(`…and ${items.length - MAX_LISTED} more.`)
  const one = items.length === 1
  const subject = one
    ? `"${first.title.replace(/[\r\n]+/g, ' ').slice(0, 150)}" will be deleted on ${day(first.purgeAfter)}`
    : `${items.length} documents will be deleted from Quillsign soon`
  const { html, text } = renderEmail({
    preheader: one ? `Download it before ${day(first.purgeAfter)} if you need a copy.` : `Download them before ${day(first.purgeAfter)} if you need copies.`,
    headline: one ? 'A signed document will be deleted soon' : 'Signed documents will be deleted soon',
    paragraphs: [
      `Hi ${input.to.name},`,
      `Your workspace keeps finished documents for a limited time. The stored files below will be deleted on the dates shown. Download anything you want to keep before then.`,
      ...lines,
      'After deletion, the envelope record, the document fingerprints (SHA-256) and the audit trail stay, so anyone can still verify a copy they kept.',
    ],
    button: { label: 'Open your documents', url: links.dashboard! },
    footer: ['You received this because you sent these documents with Quillsign.'],
  })
  try {
    await deps.mailer.send({
      to: input.to.email,
      subject: subject.slice(0, 250),
      html,
      text,
      meta: { kind: 'retention_warning', userId: input.to.userId, envelopeId: one ? first.envelopeId : undefined, links },
    })
    return true
  } catch (err) {
    deps.log.error('mail send failed', { kind: 'retention_warning', userId: input.to.userId, err })
    return false
  }
}
