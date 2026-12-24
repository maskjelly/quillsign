import type { VerifyRequest, VerifyResult } from '@quillsign/core'
import { api } from './client'

// docs/ARCHITECTURE.md §10.6 (public). Only the hash is sent, never the file.
export const verifyHash = (body: VerifyRequest) => api.post<VerifyResult>('/verify', body)
