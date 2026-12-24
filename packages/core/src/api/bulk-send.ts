import type { ActorType, Id, IsoDateTime } from './common'

// ---- bulk send (ee, 'bulk_send' entitlement, Team plan; task #60) ----
// One template + a CSV with one row per envelope. Served by ee/server under /api/ee/bulk-sends.
//
// CSV format (UTF-8, comma separated, RFC 4180 quoting, first row = headers, at most 500 data rows):
//   <Role> name, <Role> email      required for every template role, e.g. "Client name", "Client email"
//   <Role> access code             optional, 4..32 characters
//   field: <label>                 optional prefill for the template's text/checkbox fields with that label
//   title                          optional envelope title for that row (default: template title)
// With a single-role template, plain "name" and "email" headers are accepted too. Header matching ignores
// case and treats spaces, '_', '-', '.' and ':' alike ("client_email" == "Client Email").

export type BulkSendStatus = 'queued' | 'processing' | 'paused' | 'completed' | 'cancelled' | 'failed'
/** send_blocked: the batch creator may no longer send (cloud: email_not_verified); resume once they can. */
export type BulkSendPauseReason = 'quota_exceeded' | 'feature_locked' | 'send_blocked'
export type BulkSendRowStatus = 'pending' | 'processing' | 'sent' | 'failed' | 'cancelled'

/** A problem with one cell or row. `row` is the 1-based data row (the header is row 0); null = the whole file. */
export interface BulkSendRowError {
  row: number | null
  column: string | null                // header as written in the file
  message: string
}

/** How the CSV headers map onto the template. */
export interface BulkSendColumnMap {
  roles: { roleId: Id; roleName: string; name: string; email: string; accessCode: string | null }[]
  fields: { label: string; column: string; fieldCount: number }[]
  title: string | null
  ignored: string[]                    // headers that match nothing (reported as warnings)
}

export interface BulkSendRowPreview {
  row: number
  title: string
  recipients: { roleName: string; name: string; email: string }[]
}

/** POST /api/ee/bulk-sends/validate (also the 422 body details of POST /api/ee/bulk-sends). */
export interface BulkSendValidation {
  templateId: Id
  rowCount: number
  validRowCount: number
  columns: BulkSendColumnMap | null    // null when the headers could not be read
  errors: BulkSendRowError[]           // capped at 200; errorCount has the total
  errorCount: number
  warnings: string[]
  preview: BulkSendRowPreview[]        // the first rows, as they will be sent
  /** Envelopes this month: the batch needs rowCount more. limit null = unlimited. */
  quota: { limit: number | null; used: number; remaining: number | null }
}

export interface BulkSendProgress {
  total: number
  pending: number                      // includes the row being processed
  sent: number
  failed: number
  cancelled: number
}

export interface BulkSendSummary {
  id: Id
  title: string
  templateId: Id
  templateTitle: string
  status: BulkSendStatus
  pausedReason: BulkSendPauseReason | null
  failureReason: string | null
  progress: BulkSendProgress
  createdBy: { id: Id; name: string }
  createdAt: IsoDateTime
  startedAt: IsoDateTime | null
  finishedAt: IsoDateTime | null
}

export type BulkSendEventType =
  | 'bulk_send.created' | 'bulk_send.started' | 'bulk_send.paused' | 'bulk_send.resumed'
  | 'bulk_send.cancelled' | 'bulk_send.completed' | 'bulk_send.failed'

export interface BulkSendEvent {
  id: Id
  type: BulkSendEventType
  actor: { type: ActorType; id: Id | null; label: string }
  ip: string | null
  userAgent: string | null
  data: Record<string, unknown>
  createdAt: IsoDateTime
}

export interface BulkSend extends BulkSendSummary {
  subject: string | null
  message: string | null
  csv: { filename: string | null; sha256: string; rows: number }
  events: BulkSendEvent[]
}

export interface BulkSendRow {
  id: Id
  row: number
  status: BulkSendRowStatus
  title: string
  recipients: { roleName: string; name: string; email: string }[]
  envelopeId: Id | null                // set once the envelope exists (also for some failures: kept as a draft)
  error: { code: string; message: string } | null
  processedAt: IsoDateTime | null
}

export interface BulkSendRowsPage { rows: BulkSendRow[]; nextCursor: string | null }
export interface BulkSendList { items: BulkSendSummary[]; nextCursor: string | null }

/**
 * POST /api/ee/bulk-sends/validate and POST /api/ee/bulk-sends take either multipart/form-data
 * (`file` = the CSV, other keys as form fields) or JSON with the CSV text in `csv`.
 */
export interface ValidateBulkSendRequest { templateId: Id; csv?: string; filename?: string | null }
export interface CreateBulkSendRequest extends ValidateBulkSendRequest {
  title?: string                       // batch name; default "<template title> (<n> recipients)"
  subject?: string | null              // email subject for every envelope; default the template's
  message?: string | null
}
