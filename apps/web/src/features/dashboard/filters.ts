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
