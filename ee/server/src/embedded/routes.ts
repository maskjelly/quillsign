import {
  AppError,
  createRouter,
  loadEnvelopeFor,
  parseJson,
  requestMeta,
  requireAuth,
  requireFeature,
  requireSessionAuth,
  type AuthContext,
  type Deps,
} from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { MAX_ALLOWED_ORIGINS } from './origins'
import { createSession, getAllowedOrigins, normalizeOriginList, OPEN_WINDOW, revokeSession, setAllowedOrigins, setDelivery, type EmbeddedSession } from './service'

// Embedded signing API (task #110, docs/EMBEDDING.md), all under /api/ee/embedded:
//   GET    /settings                                   any member (readable without the entitlement, for the settings UI)
//   PUT    /settings                                   owner/admin, signed-in session only, + embedded_signing
//   PUT    /envelopes/:id/recipients/:rid              { embedded } on a draft; session or API key, + embedded_signing
//   POST   /envelopes/:id/recipients/:rid/sessions     API key only, + embedded_signing -> 201 EmbeddedSession
//   DELETE /sessions/:sessionId                        API key or session, + embedded_signing -> 204

export interface EmbeddedSettings { allowedOrigins: string[]; maxAllowedOrigins: number }

export const settingsSchema = z
  .object({ allowedOrigins: z.array(z.string().max(300)).max(MAX_ALLOWED_ORIGINS, `At most ${MAX_ALLOWED_ORIGINS} origins.`) })
  .strict()
export const deliverySchema = z.object({ embedded: z.boolean() }).strict()
export const sessionSchema = z
  .object({
    openWithinSeconds: z.number().int().min(OPEN_WINDOW.minSeconds).max(OPEN_WINDOW.maxSeconds).optional(),
    frameOrigin: z.string().max(300).optional(),
  })
  .strict()

function assertAdmin(auth: AuthContext) {
  if (auth.role !== 'owner' && auth.role !== 'admin') throw new AppError('forbidden', 'Only workspace owners and admins can change embedded signing settings.')
}

export function embeddedRoutes(deps: Deps) {
  const r = createRouter()

  r.get('/settings', async (c) => {
    const auth = requireAuth(c)
    return c.json<EmbeddedSettings>({ allowedOrigins: await getAllowedOrigins(deps, auth.workspaceId), maxAllowedOrigins: MAX_ALLOWED_ORIGINS })
  })

  r.put('/settings', requireFeature('embedded_signing'), async (c) => {
    // Which sites may frame signing pages is a security setting: people change it, API keys cannot.
    const auth = requireSessionAuth(c)
    assertAdmin(auth)
    const { allowedOrigins } = await parseJson(c, settingsSchema)
    const saved = await setAllowedOrigins(deps, auth.workspaceId, auth.userId, normalizeOriginList(deps, allowedOrigins))
    return c.json<EmbeddedSettings>({ allowedOrigins: saved, maxAllowedOrigins: MAX_ALLOWED_ORIGINS })
  })

  r.put('/envelopes/:id/recipients/:rid', requireFeature('embedded_signing'), async (c) => {
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'write')
    const { embedded } = await parseJson(c, deliverySchema)
    await setDelivery(deps, env, c.req.param('rid'), embedded)
    return c.json({ recipientId: c.req.param('rid'), delivery: embedded ? 'embedded' : 'email' })
  })

  r.post('/envelopes/:id/recipients/:rid/sessions', requireFeature('embedded_signing'), async (c) => {
    const auth = requireAuth(c)
    if (!auth.apiKeyId) {
      throw new AppError('forbidden', 'Embedded signing sessions are created by your application with an API key (Authorization: Bearer qs_…).')
    }
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'write')
    const input = await parseJson(c, sessionSchema)
    const session = await createSession(deps, auth, requestMeta(c), env, c.req.param('rid'), input)
    return c.json<EmbeddedSession>(session, 201)
  })

  r.delete('/sessions/:sessionId', requireFeature('embedded_signing'), async (c) => {
    const auth = requireAuth(c)
    if (auth.role === 'viewer') throw new AppError('forbidden', 'Your role in this workspace does not allow this.')
    await revokeSession(deps, auth.workspaceId, c.req.param('sessionId'))
    return c.body(null, 204)
  })

  return r
}
