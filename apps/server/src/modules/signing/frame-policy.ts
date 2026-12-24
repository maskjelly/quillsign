import { eq } from 'drizzle-orm'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv, Deps } from '../../platform/context'
import { envelopes } from '../envelopes/schema'
import { signingTokens } from './schema'
import { hashToken, TOKEN_RE } from './tokens'

// Frame policy of the signer page (ee embedded signing, docs/EMBEDDING.md). Quillsign pages are never framable
// (CSP frame-ancestors 'none' + X-Frame-Options DENY, platform/http.ts) EXCEPT the HTML of /sign/:token for a live
// embedded-session token, which may be framed by the origins the ee hook returns for that session.

/** Scheme + host (optionally a leading `*.` wildcard label) + optional port. Nothing else may reach the CSP header. */
const FRAME_ORIGIN_RE = /^https?:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/

/** Origins allowed to frame the signer page for `token`; [] for anything but a live embedded-session token. */
export async function embeddedFrameOriginsForToken(deps: Deps, token: string): Promise<string[]> {
  const hook = deps.hooks.embeddedFrameOrigins
  if (!hook || !TOKEN_RE.test(token)) return []
  const [row] = await deps.db
    .select({ id: signingTokens.id, purpose: signingTokens.purpose, revokedAt: signingTokens.revokedAt, expiresAt: signingTokens.expiresAt, workspaceId: envelopes.workspaceId })
    .from(signingTokens)
    .innerJoin(envelopes, eq(envelopes.id, signingTokens.envelopeId))
    .where(eq(signingTokens.tokenHash, hashToken(token)))
    .limit(1)
  if (!row || row.purpose !== 'embedded' || row.revokedAt || row.expiresAt.getTime() <= deps.clock().getTime()) return []
  return (await hook({ tokenId: row.id, workspaceId: row.workspaceId })).filter((o) => FRAME_ORIGIN_RE.test(o))
}

/** Mounted on GET /sign/:token (the SPA page, not the API): sets c.var.frameAncestors for securityHeaders. */
export function signerFramePolicy(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'HEAD') {
      const deps = c.get('deps')
      try {
        const origins = await embeddedFrameOriginsForToken(deps, c.req.param('token') ?? '')
        if (origins.length) c.set('frameAncestors', origins)
      } catch (err) {
        deps.log.error('embedded frame policy lookup failed; page stays unframable', { err })
      }
    }
    await next()
  }
}
