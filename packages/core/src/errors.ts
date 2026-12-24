import type { ApiError, ErrorCode } from './api/common'

/** HTTP status for every ErrorCode (docs/ARCHITECTURE.md §10). */
export const ERROR_STATUS = {
  bad_request: 400,
  unauthenticated: 401,
  feature_locked: 402,
  quota_exceeded: 402,
  forbidden: 403,
  csrf_failed: 403,
  access_code_required: 403,
  not_found: 404,
  token_invalid: 404,
  conflict: 409,
  email_taken: 409,
  invalid_state: 409,
  not_your_turn: 409,
  token_expired: 410,
  envelope_closed: 410,
  payload_too_large: 413,
  unsupported_media_type: 415,
  validation_failed: 422,
  pdf_invalid: 422,
  pdf_encrypted: 422,
  send_blocked: 422,
  access_code_locked: 423,
  verification_required: 403,
  verification_locked: 423,
  verification_unavailable: 503,
  service_unavailable: 503,
  document_purged: 410,
  legal_hold: 409,
  rate_limited: 429,
  integrity_failed: 500,
  internal: 500,
} as const satisfies Record<ErrorCode, number>

export type ErrorStatus = (typeof ERROR_STATUS)[ErrorCode]

export function isApiError(value: unknown): value is ApiError {
  if (typeof value !== 'object' || value === null || !('error' in value)) return false
  const err = (value as { error: unknown }).error
  return typeof err === 'object' && err !== null && 'code' in err && 'message' in err
}

/** One validation problem in a 422 validation_failed body. */
export interface ValidationIssue { path: string; message: string }
