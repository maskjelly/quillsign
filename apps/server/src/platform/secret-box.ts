import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { ConfigError } from './config'
import { AppError } from './errors'

// Instance key for secrets the server must read back in clear (task #188, generalised from ee SSO #99):
// webhook signing secrets, SIEM sink secrets/auth headers, SSO client secrets. AES-256-GCM.
//
//   QUILLSIGN_SECRET_KEY               32 bytes as base64/base64url (44/43 chars) or hex (64 chars). Required in production.
//   QUILLSIGN_SECRET_KEY_PREVIOUS      optional comma-separated old keys, still accepted for opening (rotation).
//   QUILLSIGN_SSO_SECRET_KEY(_PREVIOUS) the older SSO-only names: still honoured. With no QUILLSIGN_SECRET_KEY the SSO key is
//                                      the instance key; with both set, the SSO key is only accepted for opening.
//
// Sealed format (unchanged from SSO v1): v1.<kid>.<iv b64url>.<ciphertext||tag b64url>, kid = first 8 hex of sha256(key).
// Callers bind the owning row (and field) as AAD so a sealed value cannot be copied to another row or column.

export const SECRET_KEY_ENV = 'QUILLSIGN_SECRET_KEY'
export const SECRET_PREVIOUS_KEYS_ENV = 'QUILLSIGN_SECRET_KEY_PREVIOUS'
export const LEGACY_SSO_KEY_ENV = 'QUILLSIGN_SSO_SECRET_KEY'
export const LEGACY_SSO_PREVIOUS_KEYS_ENV = 'QUILLSIGN_SSO_SECRET_KEY_PREVIOUS'
export const SECRET_KEY_MISSING_MESSAGE = `This server cannot store secrets yet: the operator must set ${SECRET_KEY_ENV} (generate one with: openssl rand -base64 32).`

const SEALED_RE = /^v1\.[0-9a-f]{8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/

interface Key {
  kid: string
  key: Buffer
}

export interface SecretBox {
  /** false when no key is configured (production): sealing fails with a clear message. */
  readonly configured: boolean
  /** True when the key is the built-in development key (never in production). */
  readonly devKey: boolean
  /** Which variable supplied the primary key (null = dev key or none). */
  readonly source: typeof SECRET_KEY_ENV | typeof LEGACY_SSO_KEY_ENV | null
  seal(plain: string, aad: string): string
  /** `stale` = opened with a previous key; the caller should re-seal. Throws on an unknown key or tampering. */
  open(sealed: string, aad: string): { plain: string; stale: boolean }
}

/** True for a value produced by seal() (rows written before task #188 hold plaintext). */
export function isSealed(value: string): boolean {
  return SEALED_RE.test(value)
}

/**
 * Read a stored secret that may predate encryption: plaintext comes back as-is with `reseal: true`, as does a
 * value sealed with a previous key. Throws when a sealed value cannot be opened (unknown key, wrong AAD).
 */
export function openStored(box: SecretBox, stored: string, aad: string): { plain: string; reseal: boolean } {
  if (!isSealed(stored)) return { plain: stored, reseal: true }
  const { plain, stale } = box.open(stored, aad)
  return { plain, reseal: stale }
}

function parseKey(raw: string, name: string): Buffer {
  const v = raw.trim()
  const buf = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64url')
  if (buf.length !== 32) throw new ConfigError(`${name} must be 32 bytes, as base64 or 64 hex characters (generate one with: openssl rand -base64 32).`)
  return buf
}

const toKey = (key: Buffer): Key => ({ key, kid: createHash('sha256').update(key).digest('hex').slice(0, 8) })

const list = (raw: string | undefined, name: string): Key[] =>
  (raw ?? '')
    .split(',')
    .filter((s) => s.trim())
    .map((s) => toKey(parseKey(s, name)))

// Same derivation the SSO module used, so values sealed by a development instance before #188 still open.
const DEV_KEY = () => toKey(createHash('sha256').update('quillsign-dev-sso-secret-key').digest())

export interface LoadSecretBoxOptions {
  production: boolean
  /** Message of the AppError thrown by seal() when no key is configured. */
  missingMessage?: string
}

/** Build the instance secret box from the environment. Throws ConfigError for a malformed key. */
export function loadSecretBox(env: Record<string, string | undefined>, opts: LoadSecretBoxOptions): SecretBox {
  const val = (name: string) => (env[name]?.trim() ? env[name] : undefined)
  const instanceRaw = val(SECRET_KEY_ENV)
  const ssoRaw = val(LEGACY_SSO_KEY_ENV)
  const source = instanceRaw ? SECRET_KEY_ENV : ssoRaw ? LEGACY_SSO_KEY_ENV : null
  const devKey = source === null && !opts.production
  const primary = instanceRaw
    ? toKey(parseKey(instanceRaw, SECRET_KEY_ENV))
    : ssoRaw
      ? toKey(parseKey(ssoRaw, LEGACY_SSO_KEY_ENV))
      : devKey
        ? DEV_KEY()
        : null
  const previous = [
    ...(instanceRaw && ssoRaw ? [toKey(parseKey(ssoRaw, LEGACY_SSO_KEY_ENV))] : []),
    ...list(val(SECRET_PREVIOUS_KEYS_ENV), SECRET_PREVIOUS_KEYS_ENV),
    ...list(val(LEGACY_SSO_PREVIOUS_KEYS_ENV), LEGACY_SSO_PREVIOUS_KEYS_ENV),
  ]
  const keys = [primary, ...previous].filter((k): k is Key => k !== null)
  const missingMessage = opts.missingMessage ?? SECRET_KEY_MISSING_MESSAGE

  return {
    configured: primary !== null,
    devKey,
    source,
    seal(plain, aad) {
      if (!primary) throw new AppError('invalid_state', missingMessage)
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', primary.key, iv)
      cipher.setAAD(Buffer.from(aad))
      const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final(), cipher.getAuthTag()])
      return `v1.${primary.kid}.${iv.toString('base64url')}.${ct.toString('base64url')}`
    },
    open(sealed, aad) {
      const [v, kid, ivB64, ctB64] = sealed.split('.')
      const k = keys.find((x) => x.kid === kid)
      if (v !== 'v1' || !k || !ivB64 || !ctB64) throw new Error('Secret was sealed with an unknown key')
      const data = Buffer.from(ctB64, 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', k.key, Buffer.from(ivB64, 'base64url'))
      decipher.setAAD(Buffer.from(aad))
      decipher.setAuthTag(data.subarray(data.length - 16))
      const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString('utf8')
      return { plain, stale: k !== primary }
    },
  }
}
