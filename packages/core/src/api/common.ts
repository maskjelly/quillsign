// ---- primitives (docs/ARCHITECTURE.md §11) ----
export type Id = string
export type IsoDateTime = string
export type Sha256Hex = string

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export type EnvelopeStatus = 'draft' | 'sent' | 'completed' | 'declined' | 'voided' | 'expired'
export type RecipientRole = 'signer' | 'cc'
export type RecipientStatus = 'pending' | 'sent' | 'viewed' | 'signed' | 'declined'
export type FieldKind = 'signature' | 'initials' | 'name' | 'email' | 'date_signed' | 'text' | 'checkbox'
export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer'
export type MarkMethod = 'draw' | 'type' | 'upload'
export type ActorType = 'user' | 'recipient' | 'system' | 'api_key'

export type ErrorCode =
  | 'bad_request' | 'unauthenticated' | 'feature_locked' | 'quota_exceeded' | 'forbidden' | 'csrf_failed'
  | 'access_code_required' | 'not_found' | 'token_invalid' | 'conflict' | 'email_taken' | 'invalid_state'
  | 'not_your_turn' | 'token_expired' | 'envelope_closed' | 'payload_too_large' | 'unsupported_media_type'
  | 'validation_failed' | 'pdf_invalid' | 'pdf_encrypted' | 'send_blocked' | 'access_code_locked'
  | 'rate_limited' | 'internal'
  | 'verification_required' | 'verification_locked' // ee signer verification (SMS code)
  | 'service_unavailable' // a feature is held back until a startup step succeeds, e.g. bulk send before its access-code migration (503, task #231)
  | 'verification_unavailable' // a stored verification requirement whose verifier (ee) is not loaded (503, task #207)
  | 'document_purged' | 'legal_hold' // retention (task #100): files purged (410); legal hold blocks the change (409)
  | 'integrity_failed' // stored bytes no longer match their recorded SHA-256: never served (500, task #195)

export interface ApiError { error: { code: ErrorCode; message: string; details?: unknown } }

export interface Paginated<T> { items: T[]; nextCursor: string | null }

/** Displayed page geometry at scale 1 (after /Rotate, CropBox origin), in PDF points. */
export interface PageInfo { width: number; height: number; rotation: 0 | 90 | 180 | 270 }

export interface HealthResponse {
  ok: true
  version: string
  mode: 'selfhost' | 'cloud'
  /** Self-host only: true while the instance has no administrator yet (sign-up shows the setup token field). */
  adminSetupRequired?: boolean
  /**
   * True when the last periodic check found envelopes stuck completing (all signed, not completed after
   * STUCK_ENVELOPE_MINUTES). Omitted until the first check has run. Counts are on GET /api/admin/health.
   */
  stuckEnvelopes?: boolean
}
