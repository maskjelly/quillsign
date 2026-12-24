import type { VerifyResult } from '@quillsign/core'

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
