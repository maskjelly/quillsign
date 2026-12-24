import type { SealCertificate, SealCheckRequest, SealCheckResult, VerifyRequest, VerifyResult } from '@quillsign/core'
import { api } from './client'

// docs/ARCHITECTURE.md §10.6 (public). Only the hash is sent, never the file.
export const verifyHash = (body: VerifyRequest) => api.post<VerifyResult>('/verify', body)

/** The instance's PAdES seal certificate (404 when this server does not seal). */
export const getSealCertificate = () => api.get<SealCertificate>('/verify/seal')

/**
 * Checks a PAdES seal from its signature data only: the CMS and the digest of the signed bytes, both taken from the
 * PDF on this device by extractSeal (@quillsign/core/pdf/signature). The file itself is never sent.
 */
export const checkSeal = (body: SealCheckRequest, opts?: { signal?: AbortSignal }) =>
  api.post<SealCheckResult>('/verify/seal', body, opts)
