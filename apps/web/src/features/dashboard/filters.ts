import type { EnvelopeListView } from '@quillsign/core'

/** URL filter values (/dashboard?status=…) and their API views (DESIGN.md §5.5, PRODUCT §7.1.8). */
export const FILTERS = [
  { value: 'action', view: 'action_required', label: 'Action required' },
  { value: 'waiting', view: 'waiting', label: 'Waiting for others' },
  { value: 'completed', view: 'completed', label: 'Completed' },
  { value: 'drafts', view: 'drafts', label: 'Drafts' },
  { value: 'closed', view: 'closed', label: 'Declined · voided · expired' },
  { value: 'all', view: 'all', label: 'All' },
] as const satisfies readonly { value: string; view: EnvelopeListView; label: string }[]

export type FilterValue = (typeof FILTERS)[number]['value']

export const isFilter = (v: string | null): v is FilterValue => FILTERS.some((f) => f.value === v)
export const viewOf = (f: FilterValue): EnvelopeListView => FILTERS.find((x) => x.value === f)!.view

export const PAGE_SIZE = 25

/** "+ Date" chip (?sent=…): sent on or after the start of the range. */
export const DATE_RANGES = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
] as const
export type DateRange = (typeof DATE_RANGES)[number]['value']
export const isDateRange = (v: string | null): v is DateRange => DATE_RANGES.some((d) => d.value === v)

export function rangeStart(range: DateRange, now = new Date()): Date {
  switch (range) {
    case '7d':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)
    case '30d':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)
    case 'month':
      return new Date(now.getFullYear(), now.getMonth(), 1)
    case 'year':
      return new Date(now.getFullYear(), 0, 1)
  }
}

/** "+ Sender" chip (?sender=…). */
export const SENDERS = [
  { value: 'me', label: 'Sent by me' },
  { value: 'others', label: 'Sent by others' },
] as const
export type SenderFilter = (typeof SENDERS)[number]['value']
export const isSender = (v: string | null): v is SenderFilter => SENDERS.some((s) => s.value === v)

/** Chip state; sent as GET /api/envelopes ?sentAfter=<rangeStart ISO>&sender=me|others, filtered server-side. */
export interface ChipFilters {
  sent: DateRange | null
  sender: SenderFilter | null
}
