import type { AuditEvent, AuditEventType, Envelope } from '@quillsign/core'
import { actorName, describeAuditEvent } from '@quillsign/core/audit-text'
import {
  AppWindow, Ban, Bell, BellRing, CircleCheck, CircleX, Download, Eye, FilePlus2, FileX2, Gavel, Hourglass, KeyRound, Mail,
  MessageSquare, PenLine, Pencil, Send, ShieldAlert, ShieldCheck, Unlock, UserX, type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Button, formatDateTimeUtc, HashText, KeyValueList, plural, Timeline, type TimelineItem } from '../../../ui'
import { dayKey, longDay } from '../kit'
import './audit.css'

// Envelope events (DESIGN.md §1.4.7, §5.11; tasks #31, #142): a financial-style event log on the shared
// ui Timeline. Newest first, grouped by local day, one plain sentence per event (same wording as the
// certificate, from @quillsign/core/audit-text), actor/device line, and every row expands to the evidence
// (UTC time, IP, device, seq, event + previous hash) and the raw event in mono.

type Tone = NonNullable<TimelineItem['tone']>

const FAMILY: Record<AuditEventType, { Icon: LucideIcon; tone: Tone }> = {
  'envelope.created': { Icon: FilePlus2, tone: 'neutral' },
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
  'envelope.completion_failed': { Icon: ShieldAlert, tone: 'danger' },
  'document.downloaded': { Icon: Download, tone: 'neutral' },
  'recipient.embedded_session': { Icon: AppWindow, tone: 'neutral' },
  'recipient.sms_sent': { Icon: MessageSquare, tone: 'neutral' },
  'recipient.sms_verified': { Icon: MessageSquare, tone: 'neutral' },
  'recipient.sms_failed': { Icon: MessageSquare, tone: 'warning' },
  'envelope.files_purged': { Icon: FileX2, tone: 'warning' },
  'envelope.legal_hold_placed': { Icon: Gavel, tone: 'accent' },
  'envelope.legal_hold_released': { Icon: Unlock, tone: 'neutral' },
  'document.integrity_failed': { Icon: ShieldAlert, tone: 'danger' },
  'user.deleted': { Icon: UserX, tone: 'neutral' },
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
  if (event.type === 'recipient.reminded' && d.automatic === true) {
    const n = typeof d.reminderNumber === 'number' ? ` #${d.reminderNumber}` : ''
    return (
      <span className="qsa-extra qsa-extra--icon">
        <BellRing size={13} aria-hidden /> Automatic reminder{n}
      </span>
    )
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
    if (sig?.imageDataUrl) return <img className="qsa-sig" src={sig.imageDataUrl} alt={`Signature of ${actorName(event.actor.label)}`} />
  }
  return null
}

/** The event exactly as stored and hashed, for people who want to check it themselves. */
function rawEvent(e: AuditEvent): string {
  const { id, seq, type, actor, ip, userAgent, data, createdAt, prevHash, hash } = e
  return JSON.stringify({ id, seq, type, actor, ip, userAgent, data, createdAt, prevHash, hash }, null, 2)
}

function toItem(event: AuditEvent, envelope?: Envelope): TimelineItem {
  const { Icon, tone } = FAMILY[event.type] ?? { Icon: FilePlus2, tone: 'neutral' as Tone }
  const device = summarizeUserAgent(event.userAgent)
  const by = event.actor.type === 'system' ? 'Quillsign' : actorName(event.actor.label)
  return {
    id: event.id,
    icon: <Icon size={16} aria-hidden />,
    tone,
    time: event.createdAt,
    title: (
      <span className="qsa-title">
        <span>
          <Sentence event={event} />
        </span>
        <Extra event={event} envelope={envelope} />
      </span>
    ),
    meta: [by, device].filter(Boolean).join(' · '),
    details: (
      <div className="qsa-details">
        <KeyValueList
          items={[
            { label: 'Time (UTC)', value: <span className="qsa-mono">{formatDateTimeUtc(event.createdAt)}</span> },
            { label: 'By', value: event.actor.label },
            { label: 'IP address', value: <span className="qsa-mono">{event.ip ?? 'Not recorded'}</span> },
            { label: 'Device', value: event.userAgent ?? 'Not recorded' },
            { label: 'Event', value: <span className="qsa-mono">#{event.seq} · {event.type}</span> },
            { label: 'Event hash', value: <HashText value={event.hash} head={12} tail={8} what="event hash" /> },
            { label: 'Previous hash', value: <HashText value={event.prevHash} head={12} tail={8} what="previous hash" /> },
          ]}
        />
        <details className="qsa-raw">
          <summary>Raw event</summary>
          <pre>{rawEvent(event)}</pre>
        </details>
      </div>
    ),
  }
}

/**
 * Event log, newest first, grouped by local day with overline labels. Shows `initial` events and a
 * "Show all" button (progressive disclosure); pass `initial={Infinity}` for the whole trail.
 */
export function AuditTimeline({ events, envelope, initial = 8 }: { events: AuditEvent[]; envelope?: Envelope; initial?: number }) {
  const [all, setAll] = useState(false)
  const sorted = [...events].sort((a, b) => b.seq - a.seq)
  const shown = all ? sorted : sorted.slice(0, initial)
  const groups: { key: string; label: string; events: AuditEvent[] }[] = []
  for (const e of shown) {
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
          <Timeline timeOnly label={`Events on ${g.label}`} items={g.events.map((e) => toItem(e, envelope))} />
        </section>
      ))}
      {sorted.length > shown.length && (
        <Button variant="link" size="sm" className="qsa-more" onClick={() => setAll(true)}>
          Show all {sorted.length} events
        </Button>
      )}
    </div>
  )
}
