import { X509Certificate } from 'node:crypto'
import { sealCheckRequestSchema } from '@quillsign/core/api/schemas'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AppEnv } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { rateLimit } from '../../platform/ratelimit'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { checkSealCms, type SealVerdict } from './pades'
import { sealCertificate as storedSealCertificate } from './keys'

// Mounted at /api. Public: anyone holding a Quillsign PDF can check its seal.
//   GET  /api/verify/seal  -> the instance's seal certificate (PEM + SHA-256 fingerprint)
//   POST /api/verify/seal  -> body: SealCheckRequest JSON {cms, digest, coversWholeFile}, built in the browser from
//                             the PDF's last signature (@quillsign/core/pdf/signature); the PDF is never uploaded.
//                             Admitted before buffering: rate limit, then a 96 KB body limit; the CMS check is bounded.

/** 64 KB of CMS as base64 plus the JSON around it. */
const SEAL_CHECK_MAX_BODY = 96 * 1024

const MESSAGES: Record<SealVerdict, string> = {
  sealed_intact: 'Sealed by Quillsign — intact',
  sealed_modified: 'Sealed by Quillsign — modified after sealing',
  signed_by_other: 'Signed, but not by this Quillsign instance',
  not_sealed: 'No Quillsign seal found',
  invalid: 'The signature in this PDF could not be validated',
}

async function sealCertificate(c: Context<AppEnv>) {
  const identity = await storedSealCertificate(c.get('deps'))
  if (!identity) throw new AppError('not_found', 'This server does not seal documents.')
  return identity
}

export function sealRoutes() {
  const r = createRouter()

  r.get('/verify/seal', rateLimit({ name: 'verify_seal_cert', limit: 60, windowMs: 60_000 }), async (c) => {
    const identity = await sealCertificate(c)
    const x = new X509Certificate(identity.certPem)
    return c.json({
      algorithm: 'sha256',
      fingerprint: identity.certSha256,
      subject: x.subject,
      issuer: x.issuer,
      validFrom: new Date(x.validFrom).toISOString(),
      validTo: new Date(x.validTo).toISOString(),
      selfSigned: identity.source === 'self_signed',
      certificatePem: identity.certPem,
    })
  })

  r.post(
    '/verify/seal',
    rateLimit({ name: 'verify_seal', limit: 30, windowMs: 60_000 }),
    bodyLimit({
      maxSize: SEAL_CHECK_MAX_BODY,
      onError: () => {
        throw new AppError('payload_too_large', 'Send only the signature data (cms, digest, coversWholeFile), not the PDF.')
      },
    }),
    async (c) => {
      const body = await parseJson(c, sealCheckRequestSchema)
      // Pinned: only the instance's own seal certificate earns sealed_* verdicts (the public cert, no private key).
      const pinned = await storedSealCertificate(c.get('deps'))
      const check = checkSealCms(
        { cms: Buffer.from(body.cms, 'base64'), digest: body.digest, coversWholeFile: body.coversWholeFile },
        pinned?.certPem ?? null,
      )
      return c.json({ ...check, message: MESSAGES[check.verdict] })
    },
  )

  return r
}
