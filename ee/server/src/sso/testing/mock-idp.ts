import { createHash, randomBytes } from 'node:crypto'
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from 'jose'

// In-process OpenID Connect issuer for tests (task #99). No sockets: `idp.fetch` answers requests for the issuer
// origin and forwards anything else to `fallback`. authorize() plays the IdP login page: it checks the
// authorization request and returns the query the IdP would redirect the browser back with.

export interface MockUser {
  sub: string
  email?: string
  /** Defaults to true; null leaves the claim out (an IdP that does not say). */
  email_verified?: boolean | null
  name?: string
}

export interface MockIdpTamper {
  /** Claims merged into the next ID tokens (e.g. { nonce: 'x' }, { aud: 'other' }). */
  claims?: Record<string, unknown>
  /** Sign with a key that is not in the JWKS. */
  foreignKey?: boolean
  /** Leave the email out of the ID token (forces the userinfo call). */
  emailOnlyInUserinfo?: boolean
}

interface PendingCode {
  user: MockUser
  clientId: string
  redirectUri: string
  challenge: string
  nonce: string
  used: boolean
}

export interface MockIdp {
  issuer: string
  fetch: typeof fetch
  tamper: MockIdpTamper
  /** Discovery document fields to override (or delete with undefined). */
  discoveryPatch: Record<string, unknown>
  /** Requests seen, e.g. to assert client authentication. */
  requests: { method: string; path: string; headers: Headers; body: string }[]
  authorize(authorizationUrl: string, user: MockUser): Record<string, string>
}

export async function createMockIdp(opts: {
  clientId: string
  clientSecret: string
  clock: () => Date
  issuer?: string
  fallback?: typeof fetch
}): Promise<MockIdp> {
  const issuer = opts.issuer ?? 'https://idp.acme.test'
  const origin = new URL(issuer).origin
  const keys = await generateKeyPair('RS256')
  const foreign = await generateKeyPair('RS256')
  const publicJwk: JWK = { ...(await exportJWK(keys.publicKey)), kid: 'key-1', alg: 'RS256', use: 'sig' }
  const codes = new Map<string, PendingCode>()
  const accessTokens = new Map<string, MockUser>()

  const idp: MockIdp = {
    issuer,
    tamper: {},
    discoveryPatch: {},
    requests: [],
    authorize(authorizationUrl, user) {
      const url = new URL(authorizationUrl)
      if (`${url.origin}${url.pathname}` !== `${issuer}/authorize`) throw new Error(`not this IdP: ${authorizationUrl}`)
      const q = Object.fromEntries(url.searchParams)
      if (q.response_type !== 'code') throw new Error('response_type must be code')
      if (q.client_id !== opts.clientId) throw new Error('unknown client_id')
      if (q.code_challenge_method !== 'S256' || !q.code_challenge) throw new Error('PKCE S256 required')
      if (!q.state || !q.nonce || !q.redirect_uri) throw new Error('state, nonce and redirect_uri required')
      if (!q.scope?.split(' ').includes('openid')) throw new Error('openid scope required')
      const code = randomBytes(16).toString('hex')
      codes.set(code, { user, clientId: q.client_id, redirectUri: q.redirect_uri, challenge: q.code_challenge, nonce: q.nonce, used: false })
      return { code, state: q.state, iss: issuer }
    },
    fetch: async (input, init) => {
      const req = new Request(input instanceof URL ? input.toString() : input, init)
      const url = new URL(req.url)
      if (url.origin !== origin) {
        if (opts.fallback) return opts.fallback(input, init)
        throw new TypeError(`fetch failed: ${req.url}`)
      }
      const body = req.method === 'POST' ? await req.text() : ''
      idp.requests.push({ method: req.method, path: url.pathname, headers: req.headers, body })
      return handle(req.method, url.pathname, req.headers, body)
    },
  }

  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

  async function idToken(p: PendingCode, now: Date): Promise<string> {
    const iat = Math.floor(now.getTime() / 1000)
    const claims: Record<string, unknown> = { nonce: p.nonce, sub: p.user.sub, name: p.user.name }
    if (!idp.tamper.emailOnlyInUserinfo) {
      claims.email = p.user.email
      if (p.user.email_verified !== null) claims.email_verified = p.user.email_verified ?? true
    }
    Object.assign(claims, idp.tamper.claims)
    const key: CryptoKey = idp.tamper.foreignKey ? foreign.privateKey : keys.privateKey
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer(issuer)
      .setAudience((claims.aud as string | undefined) ?? p.clientId)
      .setIssuedAt(iat)
      .setExpirationTime(iat + 300)
      .sign(key)
  }

  async function handle(method: string, path: string, headers: Headers, body: string): Promise<Response> {
    if (method === 'GET' && path === '/.well-known/openid-configuration') {
      const doc: Record<string, unknown> = {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        userinfo_endpoint: `${issuer}/userinfo`,
        response_types_supported: ['code'],
        id_token_signing_alg_values_supported: ['RS256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
        code_challenge_methods_supported: ['S256'],
        ...idp.discoveryPatch,
      }
      return json(doc)
    }
    if (method === 'GET' && path === '/jwks') return json({ keys: [publicJwk] })
    if (method === 'POST' && path === '/token') {
      const form = new URLSearchParams(body)
      const basic = headers.get('authorization')
      const [id, secret] = basic?.startsWith('Basic ')
        ? Buffer.from(basic.slice(6), 'base64').toString().split(':').map((s) => decodeURIComponent(s.replace(/\+/g, ' ')))
        : [form.get('client_id'), form.get('client_secret')]
      if (id !== opts.clientId || secret !== opts.clientSecret) return json({ error: 'invalid_client' }, 401)
      const p = codes.get(form.get('code') ?? '')
      if (!p || p.used || form.get('grant_type') !== 'authorization_code') return json({ error: 'invalid_grant' }, 400)
      p.used = true
      if (form.get('redirect_uri') !== p.redirectUri) return json({ error: 'invalid_grant' }, 400)
      const verifier = form.get('code_verifier') ?? ''
      if (createHash('sha256').update(verifier).digest('base64url') !== p.challenge) return json({ error: 'invalid_grant' }, 400)
      const accessToken = randomBytes(16).toString('hex')
      accessTokens.set(accessToken, p.user)
      return json({ access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: await idToken(p, opts.clock()) })
    }
    if (method === 'GET' && path === '/userinfo') {
      const user = accessTokens.get(headers.get('authorization')?.replace(/^Bearer /, '') ?? '')
      if (!user) return json({ error: 'invalid_token' }, 401)
      return json({ sub: user.sub, email: user.email, email_verified: user.email_verified === null ? undefined : (user.email_verified ?? true), name: user.name })
    }
    return json({ error: 'not_found' }, 404)
  }

  return idp
}
