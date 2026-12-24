import type {
  AccessCodeRequest, ConsentRequest, DeclineRequest, SignerView, SmsSendResponse, SmsVerifyRequest, SubmitSigningRequest,
  SubmitSigningResponse,
} from '@quillsign/core'
import {
  declineSigning, fetchSignerDocument, getSignerView, giveConsent, sendSignerSmsCode, signerCertificateUrl,
  signerCompletedUrl, submitAccessCode, submitSigning, verifySignerSmsCode,
} from '../../lib/api'

/** The signer endpoints (docs/ARCHITECTURE.md §10.5) as one object, so the page can run against a dev mock. */
export interface SignerApi {
  view(): Promise<SignerView>
  accessCode(body: AccessCodeRequest): Promise<SignerView>
  consent(body: ConsentRequest): Promise<SignerView>
  /** ee SMS verification: text a one-time code to the recipient's phone. */
  smsSend(): Promise<SmsSendResponse>
  smsVerify(body: SmsVerifyRequest): Promise<SignerView>
  submit(body: SubmitSigningRequest): Promise<SubmitSigningResponse>
  decline(body: DeclineRequest): Promise<SignerView>
  documentBytes(docId: string, signal?: AbortSignal): Promise<Uint8Array>
  completedUrl: string
  certificateUrl: string
}

function realApi(token: string): SignerApi {
  return {
    view: () => getSignerView(token),
    accessCode: (body) => submitAccessCode(token, body),
    consent: (body) => giveConsent(token, body),
    smsSend: () => sendSignerSmsCode(token),
    smsVerify: (body) => verifySignerSmsCode(token, body),
    submit: (body) => submitSigning(token, body),
    decline: (body) => declineSigning(token, body),
    documentBytes: (docId, signal) => fetchSignerDocument(token, docId, signal),
    completedUrl: signerCompletedUrl(token),
    certificateUrl: signerCertificateUrl(token),
  }
}

/**
 * In development, tokens starting with "demo" run against an in-browser mock (dev/mockSigner.ts) so the flow can
 * be built and screenshotted before the backend is up. The branch is removed from production builds.
 */
export async function signerApiFor(token: string): Promise<SignerApi> {
  if (import.meta.env.DEV && token.startsWith('demo')) {
    const { createMockSignerApi } = await import('./dev/mockSigner')
    return createMockSignerApi(token)
  }
  return realApi(token)
}
