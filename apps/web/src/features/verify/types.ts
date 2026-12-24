import type { SealCheckResult, VerifyResult } from '@quillsign/core'

export interface CheckedFile {
  name: string
  size: number
}

export interface VerifyError {
  title: string
  message: string
}

// idle -> reading -> hashing -> checking -> done | failed (network / rate limit: retry keeps the fingerprint).
export type VerifyState =
  | { step: 'idle'; error?: VerifyError }
  | { step: 'reading'; file: CheckedFile; loaded: number }
  | { step: 'hashing'; file: CheckedFile }
  | { step: 'checking'; file: CheckedFile; sha256: string }
  | { step: 'failed'; file: CheckedFile; sha256: string; error: VerifyError }
  | { step: 'done'; file: CheckedFile; sha256: string; result: VerifyResult; checkedAt: string }

// PAdES seal check, run alongside the hash lookup. The signature is read on this device; POST /api/verify/seal gets
// only its CMS and the digest of the signed bytes. not_sealed / invalid can be decided locally (no request).
// selfSigned: from GET /api/verify/seal, null when that could not be read.
export type SealState =
  | { status: 'checking' }
  | { status: 'done'; result: SealCheckResult; selfSigned: boolean | null }
  | { status: 'unavailable' }
