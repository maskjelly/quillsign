import { SsrfError } from '@quillsign/server/plugin-api'
import { SsoError } from './provider'

// OIDC connection settings + discovery (task #99). OpenID Connect Discovery 1.0 §4: the document must name the
// exact issuer that was configured, and its endpoints must be https.

/** Algorithms accepted for ID tokens (asymmetric only: no `none`, no HS* client-secret MACs). */
export const OIDC_ALGS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'] as const

export const DEFAULT_OIDC_SCOPES = ['openid', 'email', 'profile']

export interface OidcConfig {
  issuer: string
  clientId: string
  /** Always includes openid. */
  scopes: string[]
  authorizationEndpoint: string
  tokenEndpoint: string
  jwksUri: string
  userinfoEndpoint: string | null
  tokenAuthMethod: 'client_secret_basic' | 'client_secret_post'
  idTokenAlgs: string[]
  /** ISO time of the last successful discovery. */
  discoveredAt: string
}

export type OidcDiscovered = Omit<OidcConfig, 'clientId' | 'scopes'>

export interface UrlPolicy {
  /** Non-production instances may use http://localhost IdPs (local Keycloak, tests). */
  allowInsecureLocalhost: boolean
  /** Cloud mode: refuse IdP hosts that are loopback, private or link-local IP literals (SSRF). */
  blockPrivateHosts: boolean
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase()
  if (LOCAL_HOSTS.has(h) || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local')) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  if (h.startsWith('[')) return true // IPv6 literals: no legitimate IdP needs one
  return false
}

/** Throws SsoError('idp_error') unless `raw` is an acceptable IdP URL under `policy`. Returns the normalized URL. */
export function checkIdpUrl(raw: string, policy: UrlPolicy, what: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SsoError('idp_error', `The ${what} is not a valid URL.`)
  }
  if (url.username || url.password) throw new SsoError('idp_error', `The ${what} must not contain credentials.`)
  const local = LOCAL_HOSTS.has(url.hostname.toLowerCase())
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local && policy.allowInsecureLocalhost)) {
    throw new SsoError('idp_error', `The ${what} must use https.`)
  }
  if (policy.blockPrivateHosts && isPrivateHost(url.hostname)) {
    throw new SsoError('idp_error', `The ${what} must be a public address.`)
  }
  url.hash = ''
  return url.toString()
}

const MAX_JSON_BYTES = 512 * 1024
const TIMEOUT_MS = 10_000

/**
 * Read at most `cap` decoded body bytes (task #213). Returns null, after cancelling the stream, as soon as the body
 * (or its declared Content-Length) goes over the cap: nothing larger is ever buffered.
 */
export async function readCappedText(res: Response, cap: number): Promise<string | null> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > cap) {
    await res.body?.cancel().catch(() => {})
    return null
  }
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > cap) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/** GET/POST JSON from an IdP with a timeout and size cap. Response bodies never reach error messages. */
export async function fetchIdpJson(fetchFn: typeof fetch, url: string, init: RequestInit, what: string): Promise<Record<string, unknown>> {
  let res: Response
  // One timeout for the whole exchange: it also aborts a body that trickles in.
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    res = await fetchFn(url, { ...init, redirect: 'error', signal })
  } catch (err) {
    if (err instanceof SsrfError && err.code === 'blocked_address') {
      throw new SsoError('idp_error', `The identity provider's ${what} address is not allowed (private or reserved network).`, { cause: err })
    }
    throw new SsoError('idp_error', `Could not reach the identity provider (${what}).`, { cause: err })
  }
  let text: string | null
  try {
    text = await readCappedText(res, MAX_JSON_BYTES)
  } catch (err) {
    throw new SsoError('idp_error', `Could not read the identity provider's ${what} response.`, { cause: err })
  }
  if (text === null) throw new SsoError('idp_error', `The identity provider's ${what} response is too large.`)
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  if (!res.ok) {
    const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : null
    throw new SsoError('idp_error', `The identity provider rejected the ${what} request (HTTP ${res.status}${code ? `, ${code.slice(0, 64)}` : ''}).`)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SsoError('idp_error', `The identity provider's ${what} response is not JSON.`)
  return body as Record<string, unknown>
}

const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : null)
const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null)

/** Fetch and validate `<issuer>/.well-known/openid-configuration`. */
export async function discoverOidc(fetchFn: typeof fetch, issuerInput: string, policy: UrlPolicy, now: Date): Promise<OidcDiscovered> {
  const issuer = checkIdpUrl(issuerInput, policy, 'issuer URL').replace(/\/$/, '')
  const doc = await fetchIdpJson(fetchFn, `${issuer}/.well-known/openid-configuration`, { headers: { accept: 'application/json' } }, 'discovery')
  const docIssuer = str(doc.issuer)
  // Some IdPs publish the issuer with a trailing slash; the ID token `iss` must then match that exact string.
  if (!docIssuer || docIssuer.replace(/\/$/, '') !== issuer) {
    throw new SsoError('idp_error', 'The discovery document names a different issuer than the one configured.')
  }
  const authorizationEndpoint = str(doc.authorization_endpoint)
  const tokenEndpoint = str(doc.token_endpoint)
  const jwksUri = str(doc.jwks_uri)
  if (!authorizationEndpoint || !tokenEndpoint || !jwksUri) {
    throw new SsoError('idp_error', 'The discovery document is missing the authorization, token or JWKS endpoint.')
  }
  const userinfo = str(doc.userinfo_endpoint)

  const responseTypes = strList(doc.response_types_supported)
  if (responseTypes && !responseTypes.includes('code')) throw new SsoError('idp_error', 'The identity provider does not support the authorization code flow.')

  const authMethods = strList(doc.token_endpoint_auth_methods_supported) ?? ['client_secret_basic']
  const tokenAuthMethod = authMethods.includes('client_secret_basic')
    ? 'client_secret_basic'
    : authMethods.includes('client_secret_post')
      ? 'client_secret_post'
      : null
  if (!tokenAuthMethod) throw new SsoError('idp_error', 'The identity provider supports neither client_secret_basic nor client_secret_post.')

  const advertised = strList(doc.id_token_signing_alg_values_supported) ?? ['RS256']
  const idTokenAlgs = advertised.filter((a) => (OIDC_ALGS as readonly string[]).includes(a))
  if (!idTokenAlgs.length) throw new SsoError('idp_error', 'The identity provider signs ID tokens only with unsupported algorithms.')

  return {
    issuer: docIssuer,
    authorizationEndpoint: checkIdpUrl(authorizationEndpoint, policy, 'authorization endpoint'),
    tokenEndpoint: checkIdpUrl(tokenEndpoint, policy, 'token endpoint'),
    jwksUri: checkIdpUrl(jwksUri, policy, 'JWKS URI'),
    userinfoEndpoint: userinfo ? checkIdpUrl(userinfo, policy, 'userinfo endpoint') : null,
    tokenAuthMethod,
    idTokenAlgs,
    discoveredAt: now.toISOString(),
  }
}
