import type { SignerView, SubmitSigningResponse } from '@quillsign/core'
import { accessCodeRequestSchema, consentRequestSchema, declineRequestSchema, submitSigningRequestSchema } from '@quillsign/core/api/schemas'
import type { Context } from 'hono'
import type { AppEnv } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { rateLimit } from '../../platform/ratelimit'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { assertSameOrigin } from '../auth/middleware'
import { recipientActor, recordEvent, requestMeta, runInTx } from '../audit/service'
import { derivedFilename, findDocument, pdfResponse } from '../envelopes/documents'
import { getEnvelopeRow } from '../envelopes/load'
import { readVerifiedForServing } from '../files/integrity'
import { assertSignScope, assertUnlocked, closedMessage, resolveSignerToken, setSignerCookie, withAccessCode, type SignerContext } from './resolve'
import { checkAccessCode, declineSigning, giveConsent, markViewed, submitSigning } from './service'
import { buildSignerView } from './view'

// /api/sign/:token/* (docs/ARCHITECTURE.md §5, §10.5). Owner: backend-envelopes (task #6).
// Authorized by the path token only (never by ambient cookies, except qs_signer for access codes).
// POSTs still require a same-origin Origin. Responses are no-store (http.ts) with Referrer-Policy no-referrer.

async function ctxFor(c: Context<AppEnv>): Promise<SignerContext> {
  return resolveSignerToken(c, c.req.param('token') ?? '')
}

async function viewJson(c: Context<AppEnv>, ctx: SignerContext) {
  return c.json<SignerView>(await buildSignerView(c.get('deps'), ctx))
}

/** Reload the envelope + recipients after a state change, keeping the token and unlock state. */
async function refresh(c: Context<AppEnv>, ctx: SignerContext): Promise<SignerContext> {
  return withAccessCode(await resolveSignerToken(c, c.req.param('token') ?? ''), ctx.accessCodePassed)
}

export function signingRoutes() {
  const r = createRouter()
  r.use('*', rateLimit({ name: 'sign', limit: 120, windowMs: 60_000 }))
  r.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') assertSameOrigin(c)
    await next()
  })

  r.get('/:token', async (c) => {
    const ctx = await ctxFor(c)
    await markViewed(c.get('deps'), ctx, requestMeta(c))
    return viewJson(c, ctx)
  })

  r.post(
    '/:token/access-code',
    rateLimit({ name: 'sign-access-code', limit: 10, windowMs: 60_000, key: (c) => c.req.param('token') ?? 'none' }),
    async (c) => {
      const deps = c.get('deps')
      const ctx = await ctxFor(c)
      const { code } = await parseJson(c, accessCodeRequestSchema)
      if (ctx.scope === 'closed') throw new AppError('envelope_closed', closedMessage(ctx.envelope.status))
      const outcome = await checkAccessCode(deps, ctx, requestMeta(c), code)
      if (!outcome.ok) {
        if (outcome.attemptsLeft === 0) throw new AppError('access_code_locked', 'Too many wrong access codes. Ask the sender to unlock this link.')
        throw new AppError('access_code_required', 'That access code is not correct.', { attemptsLeft: outcome.attemptsLeft })
      }
      if (outcome.session) setSignerCookie(c, deps, outcome.session) // created in the same transaction as the pass (#91)
      const unlocked = withAccessCode(ctx, true) // still locked while an SMS code is pending (ee)
      await markViewed(deps, unlocked, requestMeta(c))
      return viewJson(c, unlocked)
    },
  )

  r.get('/:token/documents/:docId', async (c) => {
    const deps = c.get('deps')
    const ctx = await ctxFor(c)
    assertSignScope(ctx)
    assertUnlocked(ctx)
    const doc = await findDocument(deps, ctx.envelope.id, c.req.param('docId'))
    const { bytes } = await readVerifiedForServing(deps, doc.fileId, { expectSha256: doc.sha256 }, {
      workspaceId: ctx.envelope.workspaceId, envelopeId: ctx.envelope.id, file: 'original', documentId: doc.id, filename: doc.filename,
      channel: 'signer_download', actor: recipientActor(ctx.recipient), meta: requestMeta(c),
    })
    return pdfResponse(bytes, doc.filename)
  })

  r.post('/:token/consent', async (c) => {
    const deps = c.get('deps')
    const ctx = await ctxFor(c)
    assertSignScope(ctx)
    assertUnlocked(ctx)
    const { disclosureVersion } = await parseJson(c, consentRequestSchema)
    await giveConsent(deps, ctx, requestMeta(c), disclosureVersion)
    return viewJson(c, await refresh(c, ctx))
  })

  r.post('/:token/submit', async (c) => {
    const deps = c.get('deps')
    const ctx = await ctxFor(c)
    if (ctx.scope !== 'sign' && ctx.recipient.status === 'signed') {
      // A retried submit (e.g. the final response was lost and the link now has download scope): §10.5 says 409.
      assertUnlocked(ctx)
      throw new AppError('invalid_state', 'You have already finished this document.')
    }
    assertSignScope(ctx)
    assertUnlocked(ctx)
    const input = await parseJson(c, submitSigningRequestSchema)
    await submitSigning(deps, ctx, requestMeta(c), input)
    const after = await refresh(c, ctx)
    return c.json<SubmitSigningResponse>({ recipientStatus: 'signed', envelopeStatus: after.envelope.status, view: await buildSignerView(deps, after) })
  })

  r.post('/:token/decline', async (c) => {
    const deps = c.get('deps')
    const ctx = await ctxFor(c)
    assertSignScope(ctx)
    assertUnlocked(ctx)
    const { reason } = await parseJson(c, declineRequestSchema)
    await declineSigning(deps, ctx, requestMeta(c), reason)
    return viewJson(c, await refresh(c, ctx))
  })

  const download = (which: 'completed' | 'certificate') => async (c: Context<AppEnv>) => {
    const deps = c.get('deps')
    const ctx = await ctxFor(c)
    if (ctx.scope !== 'download') {
      throw ctx.scope === 'sign'
        ? new AppError('invalid_state', 'The completed document is available once everyone has signed.')
        : new AppError('envelope_closed', closedMessage(ctx.envelope.status))
    }
    assertUnlocked(ctx)
    const env = await getEnvelopeRow(deps.db, ctx.envelope.id)
    const fileId = which === 'completed' ? env.completedFileId : env.certificateFileId
    if (!fileId) throw new AppError('invalid_state', 'The completed document is still being prepared. Try again in a minute.')
    const filename = derivedFilename(env.title, which === 'completed' ? ' (signed)' : ' (certificate)')
    const { bytes } = await readVerifiedForServing(
      deps,
      fileId,
      { expectSha256: which === 'completed' ? env.completedSha256 : env.certificateSha256 },
      { workspaceId: env.workspaceId, envelopeId: env.id, file: which, filename, channel: 'signer_download', actor: recipientActor(ctx.recipient), meta: requestMeta(c) },
    )
    await runInTx(deps.db, (tx) =>
      recordEvent(deps, tx, {
        envelopeId: env.id,
        type: 'document.downloaded',
        actor: recipientActor(ctx.recipient),
        meta: requestMeta(c),
        data: { file: which, filename, recipientId: ctx.recipient.id },
      }),
    )
    return pdfResponse(bytes, filename)
  }
  r.get('/:token/completed', download('completed'))
  r.get('/:token/certificate', download('certificate'))

  return r
}
