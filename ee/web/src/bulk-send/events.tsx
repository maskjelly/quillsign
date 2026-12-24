import type { BulkSendEvent, BulkSendPauseReason } from '@quillsign/core'
import { Ban, CircleCheck, CircleX, Pause, Play, Plus, Send } from 'lucide-react'
import { plural, type TimelineItem } from './community'

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** Exhaustive: a new pause reason must get a title here. */
const PAUSE_TITLES: Record<BulkSendPauseReason, string> = {
  quota_exceeded: 'Paused: monthly envelope limit reached',
  feature_locked: 'Paused: bulk send isn’t in the current plan',
  send_blocked: 'Paused: the sender’s email address isn’t verified',
}
const pauseTitle = (reason: unknown) => (typeof reason === 'string' && Object.hasOwn(PAUSE_TITLES, reason) ? PAUSE_TITLES[reason as BulkSendPauseReason] : 'Paused')

/** Plain-language activity entries for a batch's event log. */
export function eventItem(e: BulkSendEvent): TimelineItem {
  const d = e.data
  const base = { id: e.id, time: e.createdAt, meta: e.actor.type === 'system' ? 'Quillsign' : e.actor.label }
  switch (e.type) {
    case 'bulk_send.created': {
      const rows = num(d.rows)
      const tpl = str(d.templateTitle)
      return { ...base, icon: <Plus />, title: `Created${tpl ? ` from “${tpl}”` : ''}${rows !== null ? ` with ${plural(rows, 'row')}` : ''}` }
    }
    case 'bulk_send.started':
      return { ...base, icon: <Send />, tone: 'accent', title: 'Started sending' }
    case 'bulk_send.paused':
      return {
        ...base,
        icon: <Pause />,
        tone: 'warning',
        title: pauseTitle(d.reason),
        details: str(d.message) ?? undefined,
      }
    case 'bulk_send.resumed':
      return { ...base, icon: <Play />, tone: 'accent', title: 'Resumed' }
    case 'bulk_send.cancelled': {
      const n = num(d.cancelledRows)
      return { ...base, icon: <Ban />, tone: 'neutral', title: n ? `Cancelled; ${plural(n, 'unsent row')} won’t be sent` : 'Cancelled' }
    }
    case 'bulk_send.completed': {
      const sent = num(d.sent)
      const failed = num(d.failed)
      return {
        ...base,
        icon: <CircleCheck />,
        tone: failed ? 'warning' : 'success',
        title: sent !== null ? `Finished: ${sent} sent${failed ? `, ${failed} failed` : ''}` : 'Finished',
      }
    }
    case 'bulk_send.failed':
      return { ...base, icon: <CircleX />, tone: 'danger', title: 'Stopped because of an error', details: str(d.reason) ?? undefined }
    default:
      return { ...base, title: e.type }
  }
}
