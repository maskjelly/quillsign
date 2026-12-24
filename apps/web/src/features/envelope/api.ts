import type { ApiError, EnvelopeRetention, LegalHold, ReminderSchedule, ReminderSettings } from '@quillsign/core'
import { api, ApiClientError, seg } from '../../lib/api'

// Envelope-detail-only endpoints (retention #100/#161, reminders #24/#111, legal hold ee). Kept in the
// feature until another screen needs them; then they move to lib/api.

const base = (id: string) => `/envelopes/${seg(id)}`
const holdPath = (id: string) => `/ee/retention/envelopes/${seg(id)}`

export const getEnvelopeRetention = (id: string) => api.get<EnvelopeRetention>(`${base(id)}/retention`)
export const getReminderSchedule = (id: string) => api.get<ReminderSchedule>(`${base(id)}/reminders`)
export const putReminderSettings = (id: string, body: ReminderSettings) => api.put<ReminderSchedule>(`${base(id)}/reminders`, body)

export const getLegalHolds = (id: string) => api.get<{ items: LegalHold[] }>(`${holdPath(id)}/holds`)
export const placeLegalHold = (id: string, reason: string) => api.put<LegalHold>(`${holdPath(id)}/hold`, { reason })
export const releaseLegalHold = (id: string, reason?: string) => api.del<LegalHold>(`${holdPath(id)}/hold`, undefined, reason ? { reason } : {})

/** `details.purgedAt` of a 410 document_purged error, if that is what `err` is. */
export function purgedAtOf(err: unknown): string | null {
  if (!(err instanceof ApiClientError) || err.code !== 'document_purged') return null
  const at = (err.details as { purgedAt?: unknown } | undefined)?.purgedAt
  return typeof at === 'string' ? at : ''
}

function filenameFrom(disposition: string | null): string | null {
  if (!disposition) return null
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1])
    } catch {
      /* fall through */
    }
  }
  return /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? null
}

/**
 * Download a same-origin file (cookie auth) through fetch, so API errors (410 document_purged after a
 * retention purge, 404, 403) come back as ApiClientError instead of a saved JSON file.
 */
export async function downloadFile(url: string, fallbackName: string): Promise<void> {
  let res: Response
  try {
    res = await fetch(url, { credentials: 'same-origin' })
  } catch {
    throw new ApiClientError(0, 'internal', 'Could not reach Quillsign. Check your connection and try again.')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => undefined)) as Partial<ApiError> | undefined
    const e = body?.error
    throw new ApiClientError(res.status, e?.code ?? (res.status === 404 ? 'not_found' : 'internal'), e?.message ?? `Download failed (${res.status}).`, e?.details)
  }
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = filenameFrom(res.headers.get('Content-Disposition')) ?? fallbackName
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 30_000)
}
