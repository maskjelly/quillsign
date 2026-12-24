import type { AuditEvent, AuditEventType, Envelope } from '@quillsign/core'
import { actorName, describeAuditEvent } from '@quillsign/core/audit-text'
import { Ban, Bell, CircleCheck, CircleX, Download, Eye, FileText, Hourglass, KeyRound, Mail, PenLine, Pencil, Send, ShieldCheck, type LucideIcon } from 'lucide-react'
import { formatDateTimeUtc, HashText, KeyValueList, plural, Timeline, type TimelineItem } from '../../../ui'
import { dayKey, longDay } from '../kit'
import './audit.css'

// Audit trail (DESIGN.md §4.3 Timeline, §5.11; task #31) on the shared ui Timeline: icon per event
// family, one plain sentence (same wording as the certificate, from @quillsign/core/audit-text),
// actor/device line, local time with UTC in the tooltip, expandable evidence (UTC time, IP, user
// agent, event + previous hash).

type Tone = NonNullable<TimelineItem['tone']>

const FAMILY: Record<AuditEventType, { Icon: LucideIcon; tone: Tone }> = {
  'envelope.created': { Icon: FileText, tone: 'neutral' },
  'envelope.sent': { Icon: Send, tone: 'accent' },
  'recipient.invited': { Icon: Mail, tone: 'neutral' },
  'recipient.email_failed': { Icon: Mail, tone: 'danger' },
  'recipient.viewed': { Icon: Eye, tone: 'neutral' },
  'recipient.consented': { Icon: ShieldCheck, tone: 'neutral' },
  'recipient.access_code_passed': { Icon: KeyRound, tone: 'neutral' },
  'recipient.access_code_failed': { Icon: KeyRound, tone: 'warning' },
  'recipient.signed': { Icon: PenLine, tone: 'success' },
  'recipient.declined': { Icon: CircleX, tone: 'danger' },
  'recipient.reminded': { Icon: Bell, tone: 'neutral' },
  'recipient.corrected': { Icon: Pencil, tone: 'neutral' },
  'envelope.completed': { Icon: CircleCheck, tone: 'success' },
  'envelope.voided': { Icon: Ban, tone: 'neutral' },
  'envelope.expired': { Icon: Hourglass, tone: 'warning' },
  'document.downloaded': { Icon: Download, tone: 'neutral' },
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Short "Chrome on macOS" style summary; the full string stays in the details. */
function summarizeUserAgent(ua: string | null): string | null {
  if (!ua) return null
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null
  if (browser && os) return `${browser} on ${os}`
  return browser ?? os ?? (ua.length > 48 ? `${ua.slice(0, 48)}…` : ua)
}

/** Sentence with the leading person's name emphasised. */
function Sentence({ event }: { event: AuditEvent }) {
  const text = describeAuditEvent(event)
  const subject = str(event.data.recipientName) ?? actorName(event.actor.label)
  if (subject && text.startsWith(subject)) {
    return (
      <>
        <strong>{subject}</strong>
        {text.slice(subject.length)}
      </>
    )
  }
  return <>{text}</>
}

/** Event-specific extra line (who it went to, disclosure version, the signature itself). */
function Extra({ event, envelope }: { event: AuditEvent; envelope?: Envelope }) {
  const d = event.data
  if (event.type === 'envelope.sent' && Array.isArray(d.recipients)) {
    const signers = (d.recipients as { name?: string; role?: string }[]).filter((r) => r.role !== 'cc')
    const names = signers.map((r) => r.name).filter(Boolean).join(', ')
    return <span className="qsa-extra">{names ? `To ${names} (${plural(signers.length, 'signer')})` : plural(signers.length, 'signer')}</span>
  }
  if (event.type === 'recipient.consented' && str(d.disclosureVersion)) {
    return <span className="qsa-extra">Disclosure {str(d.disclosureVersion)}</span>
  }
  if (event.type === 'recipient.access_code_failed' && d.locked === true) {
    return <span className="qsa-extra">Locked after too many wrong attempts.</span>
  }
  if (event.type === 'recipient.signed' && envelope) {
    const rid = str(d.recipientId) ?? event.actor.id
    const sig = envelope.signatures.find((s) => s.recipientId === rid && s.kind === 'signature') ?? envelope.signatures.find((s) => s.recipientId === rid)
    if (sig) return <img className="qsa-sig" src={sig.imageDataUrl} alt={`Signature of ${actorName(event.actor.label)}`} />
  }
  return null
}

function toItem(event: AuditEvent, envelope?: Envelope): TimelineItem {
  const { Icon, tone } = FAMILY[event.type] ?? { Icon: FileText, tone: 'neutral' as Tone }
  const device = summarizeUserAgent(event.userAgent)
  const by = event.actor.type === 'system' ? 'Quillsign' : actorName(event.actor.label)
  return {
    id: event.id,
    icon: <Icon size={16} aria-hidden />,
    tone,
    time: event.createdAt,
    title: (
      <span className="qsa-title">
        <Sentence event={event} />
        <Extra event={event} envelope={envelope} />
      </span>
    ),
    meta: [by, device].filter(Boolean).join(' · '),
    details: (
      <KeyValueList
        className="qsa-details"
        items={[
          { label: 'Time (UTC)', value: <span className="qsa-mono">{formatDateTimeUtc(event.createdAt)}</span> },
          { label: 'By', value: event.actor.label },
          { label: 'IP address', value: <span className="qsa-mono">{event.ip ?? 'Not recorded'}</span> },
          { label: 'Device', value: event.userAgent ?? 'Not recorded' },
          { label: 'Event', value: <span className="qsa-mono">#{event.seq} {event.type}</span> },
          { label: 'Event hash', value: <HashText value={event.hash} head={10} tail={6} what="event hash" /> },
          { label: 'Previous hash', value: <HashText value={event.prevHash} head={10} tail={6} what="previous hash" /> },
        ]}
      />
    ),
  }
}

/** Full trail, oldest first, grouped by local day. */
export function AuditTimeline({ events, envelope }: { events: AuditEvent[]; envelope?: Envelope }) {
  const groups: { key: string; label: string; events: AuditEvent[] }[] = []
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    const key = dayKey(e.createdAt)
    const last = groups[groups.length - 1]
    if (last?.key === key) last.events.push(e)
    else groups.push({ key, label: longDay(e.createdAt), events: [e] })
  }
  return (
    <div className="qsa-timeline">
      {groups.map((g) => (
        <section key={g.key} className="qsa-day" aria-label={g.label}>
          <h3 className="qsx-overline">{g.label}</h3>
          <Timeline label={`Audit events on ${g.label}`} items={g.events.map((e) => toItem(e, envelope))} />
        </section>
      ))}
    </div>
  )
}

/** Recent activity, newest first (envelope detail while in progress). */
export function RecentActivity({ events, envelope, limit = 5 }: { events: AuditEvent[]; envelope?: Envelope; limit?: number }) {
  const recent = [...events].sort((a, b) => b.seq - a.seq).slice(0, limit)
  return <Timeline label="Recent activity" items={recent.map((e) => toItem(e, envelope))} />
}
