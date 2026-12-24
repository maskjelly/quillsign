import { createHash, timingSafeEqual } from 'node:crypto'
import { randomToken } from '@quillsign/core'
import { createLocalJWKSet, errors as joseErrors, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose'
import { fetchIdpJson, type OidcConfig } from './oidc-config'
import { SsoError, type SsoAssertedIdentity, type SsoProtocolHandler } from './provider'

// OpenID Connect authorization code flow with PKCE (S256), state and nonce (task #99).
// The ID token is verified against the IdP's JWKS with jose: signature (asymmetric algs only), iss, aud, exp/iat
// (60 s leeway, against deps.clock), nonce, and azp when there are several audiences.

const JWKS_TTL_MS = 10 * 60 * 1000
const JWKS_MIN_REFRESH_MS = 30 * 1000
const CLOCK_TOLERANCE_S = 60

const b64url = (buf: Buffer) => buf.toString('base64url')
export const pkceChallenge = (verifier: string) => b64url(createHash('sha256').update(verifier).digest())

function sameString(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

export function createOidcHandler(opts: { fetch: typeof fetch; clock: () => Date }): SsoProtocolHandler<OidcConfig> {
  const jwksCache = new Map<string, { jwks: JSONWebKeySet; fetchedAt: number }>()

  async function getJwks(uri: string, forceRefresh: boolean): Promise<JSONWebKeySet> {
    const now = opts.clock().getTime()
    const hit = jwksCache.get(uri)
    if (hit && now - hit.fetchedAt < (forceRefresh ? JWKS_MIN_REFRESH_MS : JWKS_TTL_MS)) return hit.jwks
    const body = await fetchIdpJson(opts.fetch, uri, { headers: { accept: 'application/json' } }, 'JWKS')
    if (!Array.isArray(body.keys)) throw new SsoError('idp_error', 'The identity provider JWKS has no keys.')
    const jwks = { keys: body.keys } as JSONWebKeySet
    jwksCache.set(uri, { jwks, fetchedAt: now })
    return jwks
  }

  async function verifyIdToken(config: OidcConfig, idToken: string, nonce: string): Promise<JWTPayload> {
    const verifyWith = async (jwks: JSONWebKeySet) =>
      jwtVerify(idToken, createLocalJWKSet(jwks), {
        issuer: config.issuer,
        audience: config.clientId,
        algorithms: config.idTokenAlgs,
        currentDate: opts.clock(),
        clockTolerance: CLOCK_TOLERANCE_S,
        requiredClaims: ['sub', 'iat', 'exp'],
      })
    let payload: JWTPayload
    try {
      try {
        ;({ payload } = await verifyWith(await getJwks(config.jwksUri, false)))
      } catch (err) {
        // Key rotation: an unknown kid triggers one JWKS refresh (rate limited by JWKS_MIN_REFRESH_MS).
        if (!(err instanceof joseErrors.JWKSNoMatchingKey)) throw err
        ;({ payload } = await verifyWith(await getJwks(config.jwksUri, true)))
      }
    } catch (err) {
      if (err instanceof SsoError) throw err
      throw new SsoError('token_invalid', `ID token rejected: ${(err as Error).message}`, { cause: err })
    }
    if (typeof payload.nonce !== 'string' || !sameString(payload.nonce, nonce)) throw new SsoError('token_invalid', 'ID token nonce does not match.')
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
    if ((aud.length > 1 || payload.azp !== undefined) && payload.azp !== config.clientId) {
      throw new SsoError('token_invalid', 'ID token azp does not match the client id.')
    }
    return payload
  }

  return {
    protocol: 'oidc',

    async begin({ config, redirectUri, state }) {
      const nonce = randomToken()
      const codeVerifier = randomToken() // 43 base64url chars = RFC 7636 minimum length, 256 bits
      const url = new URL(config.authorizationEndpoint)
      const params: Record<string, string> = {
        response_type: 'code',
        client_id: config.clientId,
        redirect_uri: redirectUri,
        scope: config.scopes.join(' '),
        state,
        nonce,
        code_challenge: pkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
      }
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
      return { redirectUrl: url.toString(), attempt: { nonce, codeVerifier } }
    },

    async complete({ config, secret, redirectUri, params, attempt }) {
      if (params.error) {
        throw new SsoError('idp_error', `The identity provider returned ${params.error.slice(0, 64)}${params.error_description ? `: ${params.error_description.slice(0, 200)}` : ''}.`)
      }
      // RFC 9207 mix-up defence when the IdP sends `iss` back.
      if (params.iss !== undefined && params.iss !== config.issuer) throw new SsoError('token_invalid', 'The response came from a different issuer.')
      const code = params.code
      if (!code || code.length > 4096) throw new SsoError('idp_error', 'The identity provider did not return an authorization code.')
      if (!attempt.nonce || !attempt.codeVerifier) throw new SsoError('state_invalid', 'Login attempt is missing its secrets.')
      if (!secret) throw new SsoError('sso_unavailable', 'The connection has no client secret.')

      const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: attempt.codeVerifier })
      const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }
      if (config.tokenAuthMethod === 'client_secret_basic') {
        // RFC 6749 §2.3.1: form-urlencode id and secret before base64.
        const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, '+')
        headers.authorization = `Basic ${Buffer.from(`${enc(config.clientId)}:${enc(secret)}`).toString('base64')}`
      } else {
        form.set('client_id', config.clientId)
        form.set('client_secret', secret)
      }
      const tokens = await fetchIdpJson(opts.fetch, config.tokenEndpoint, { method: 'POST', headers, body: form.toString() }, 'token')
      if (typeof tokens.id_token !== 'string') throw new SsoError('token_invalid', 'The token response has no ID token.')
      const claims = await verifyIdToken(config, tokens.id_token, attempt.nonce)
      const subject = claims.sub!

      let email = typeof claims.email === 'string' ? claims.email : null
      let emailVerified = typeof claims.email_verified === 'boolean' ? claims.email_verified : null
      let name = nameFrom(claims)
      if (!email && config.userinfoEndpoint && typeof tokens.access_token === 'string') {
        const info = await fetchIdpJson(
          opts.fetch,
          config.userinfoEndpoint,
          { headers: { authorization: `Bearer ${tokens.access_token}`, accept: 'application/json' } },
          'userinfo',
        )
        if (info.sub !== subject) throw new SsoError('token_invalid', 'The userinfo subject does not match the ID token.')
        // The verification flag must come from the response that supplied the address (#223): never borrow the ID token's.
        email = typeof info.email === 'string' ? info.email : null
        emailVerified = typeof info.email_verified === 'boolean' ? info.email_verified : null
        name ??= nameFrom(info)
      }
      if (!email) throw new SsoError('email_missing', 'The identity provider did not share an email address (request the email scope).')
      const identity: SsoAssertedIdentity = { subject, email, emailVerified, name }
      return identity
    },
  }
}

function nameFrom(claims: Record<string, unknown>): string | null {
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return s(claims.name) ?? ([s(claims.given_name), s(claims.family_name)].filter(Boolean).join(' ') || null)
}
