import type {
  AccessCodeRequest, ConsentRequest, DeclineRequest, SignerView, SubmitSigningRequest, SubmitSigningResponse,
} from '@quillsign/core'
import { api, buildUrl, seg } from './client'

// docs/ARCHITECTURE.md §10.5. Authorized by the path token (plus qs_signer cookie for access codes).
const base = (token: string) => `/sign/${seg(token)}`

export const getSignerView = (token: string) => api.get<SignerView>(base(token))
export const submitAccessCode = (token: string, body: AccessCodeRequest) => api.post<SignerView>(`${base(token)}/access-code`, body)
export const giveConsent = (token: string, body: ConsentRequest) => api.post<SignerView>(`${base(token)}/consent`, body)
export const submitSigning = (token: string, body: SubmitSigningRequest) =>
  api.post<SubmitSigningResponse>(`${base(token)}/submit`, body)
export const declineSigning = (token: string, body: DeclineRequest) => api.post<SignerView>(`${base(token)}/decline`, body)

/** PDF bytes for pdf.js rendering (served as attachment; fetched, never navigated to). */
export async function fetchSignerDocument(token: string, docId: string, signal?: AbortSignal): Promise<Uint8Array> {
  const res = await fetch(buildUrl(`${base(token)}/documents/${seg(docId)}`), { credentials: 'same-origin', signal })
  if (!res.ok) throw new Error(`Could not load the document (${res.status}).`)
  return new Uint8Array(await res.arrayBuffer())
}
export const signerCompletedUrl = (token: string) => buildUrl(`${base(token)}/completed`)
export const signerCertificateUrl = (token: string) => buildUrl(`${base(token)}/certificate`)
