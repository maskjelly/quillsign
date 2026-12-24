import type { SignerView, SmsSendResponse, SmsUsage, SmsVerificationList, SmsRecipientSetting } from '@quillsign/core'
import {
  AppError,
  assertFeature,
  assertSameOrigin,
  buildSignerView,
  createRouter,
  entitlementsFor,
  loadEnvelopeFor,
  markViewed,
  parseJson,
  rateLimit,
  requestMeta,
  requireAuth,
  resolveSignerToken,
  userActor,
  validationFailed,
  type AppEnv,
  type SignerContext,
} from '@quillsign/server/plugin-api'
import type { Context } from 'hono'
import { setCookie } from 'hono/cookie'
import { z } from 'zod'
import { SMS_SESSION_MS } from './codes'
import { usageSummary } from './credits'
import { normalizePhone } from './phone'
import {
  listForEnvelope,
  loadEditableRecipient,
  removeRecipientPhone,
  sendCode,
  setRecipientPhone,
  SMS_COOKIE,
  verifyCode,
  type SmsRuntime,
} from './service'

// SMS verification API (task #109).
//   Sender (session or API key; envelope 'write' access, entitlement sms_verification to turn it on):
//     GET    /api/ee/envelopes/:id/sms-verification                 -> SmsVerificationList
//     PUT    /api/ee/envelopes/:id/sms-verification/:recipientId    {phone} -> SmsRecipientSetting
//     DELETE /api/ee/envelopes/:id/sms-verification/:recipientId    -> 204
//     GET    /api/ee/sms/usage                                      -> SmsUsage (active workspace, this UTC month)
//   Signer (path token; mounted under /api/sign so the signing router's rate limit + same-origin checks apply):
//     POST   /api/sign/:token/sms/send                              -> SmsSendResponse
//     POST   /api/sign/:token/sms/verify   {code}                   -> SignerView (+ cookie qs_signer_sms)

export const putSchema = z.object({ phone: z.string().max(40) }).strict()
export const verifySchema = z.object({ code: z.string().max(20) }).strict()

export function smsSenderRoutes(rt: SmsRuntime) {
  const r = createRouter()

  r.get('/:id/sms-verification', async (c) => {
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'read')
    return c.json<SmsVerificationList>({ available: rt.sender !== null, items: await listForEnvelope(rt, env.id) })
  })

  r.put('/:id/sms-verification/:recipientId', async (c) => {
    const auth = requireAuth(c)
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'write')
    assertFeature(await entitlementsFor(rt.deps, env.workspaceId), 'sms_verification')
    const { phone } = await parseJson(c, putSchema)
    const e164 = normalizePhone(phone)
    if (!e164) throw validationFailed([{ path: 'phone', message: 'Enter a mobile number with its country code, for example +1 415 555 0123.' }])
    if (!rt.sender) throw new AppError('invalid_state', 'Text messages are not configured on this server. Ask your administrator to set up an SMS provider.')
    const recipient = await loadEditableRecipient(rt, env, c.req.param('recipientId'))
    const setting = await setRecipientPhone(rt, { envelope: env, recipient, phoneE164: e164, actor: userActor(auth), meta: requestMeta(c) })
    return c.json<SmsRecipientSetting>(setting)
  })

  // Turning it off needs no entitlement, so a downgraded workspace can still remove it.
  r.delete('/:id/sms-verification/:recipientId', async (c) => {
    const auth = requireAuth(c)
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'write')
    const recipient = await loadEditableRecipient(rt, env, c.req.param('recipientId'))
    const removed = await removeRecipientPhone(rt, { envelope: env, recipient, actor: userActor(auth), meta: requestMeta(c) })
    if (!removed) throw new AppError('not_found', 'Text-message verification is not set up for this recipient.')
    return c.body(null, 204)
  })

  return r
}

export function smsUsageRoutes(rt: SmsRuntime) {
  const r = createRouter()
  r.get('/usage', async (c) => {
    const auth = requireAuth(c)
    c.header('Cache-Control', 'private, no-store')
    return c.json<SmsUsage>(await usageSummary(rt.deps, rt.credits, auth.workspaceId))
  })
  return r
}

async function signerCtx(c: Context<AppEnv>): Promise<SignerContext> {
  assertSameOrigin(c)
  const ctx = await resolveSignerToken(c, c.req.param('token') ?? '')
  if (ctx.scope === 'closed') throw new AppError('envelope_closed', 'This document can no longer be signed.')
  if (!ctx.accessCodePassed) throw new AppError('access_code_required', 'Enter the access code from the sender first.')
  if (!ctx.verification) throw new AppError('not_found', 'Text-message verification is not set up for this signing link.')
  return ctx
}

const tokenKey = (c: Context<AppEnv>) => c.req.param('token') ?? 'none'

export function smsSignerRoutes(rt: SmsRuntime) {
  const r = createRouter()

  r.post('/:token/sms/send', rateLimit({ name: 'sign-sms-send', limit: 5, windowMs: 60_000, key: tokenKey }), async (c) => {
    const ctx = await signerCtx(c)
    if (ctx.verification!.verified) return c.json<SmsSendResponse>({ verification: ctx.verification! })
    return c.json<SmsSendResponse>({ verification: await sendCode(rt, ctx, requestMeta(c)) })
  })

  r.post('/:token/sms/verify', rateLimit({ name: 'sign-sms-verify', limit: 10, windowMs: 60_000, key: tokenKey }), async (c) => {
    const ctx = await signerCtx(c)
    const { code } = await parseJson(c, verifySchema)
    const deps = c.get('deps')
    if (!ctx.verification!.verified) {
      const outcome = await verifyCode(rt, ctx, requestMeta(c), code)
      if (!outcome.ok) throw outcome.error
      setCookie(c, SMS_COOKIE, outcome.sessionValue, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: deps.config.secureCookies,
        path: '/api/sign',
        maxAge: SMS_SESSION_MS / 1000,
      })
    }
    const verified: SignerContext = { ...ctx, verification: { ...ctx.verification!, verified: true, codeSent: false, codeExpiresAt: null }, unlocked: true }
    await markViewed(deps, verified, requestMeta(c))
    return c.json<SignerView>(await buildSignerView(deps, verified))
  })

  return r
}
