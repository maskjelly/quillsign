import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { AppError } from '@quillsign/server/plugin-api'

// Sealing SSO secrets at rest (task #99): AES-256-GCM with a 32-byte key from the environment.
//   QUILLSIGN_SSO_SECRET_KEY            32 bytes as base64/base64url (44/43 chars) or hex (64 chars). Required in production.
//   QUILLSIGN_SSO_SECRET_KEY_PREVIOUS   optional comma-separated old keys, still accepted for opening (rotation).
// Sealed format: v1.<kid>.<iv b64url>.<ciphertext||tag b64url>, kid = first 8 hex of sha256(key). The connection
// id is bound as AAD so a sealed value cannot be moved to another connection row.

export const SSO_KEY_ENV = 'QUILLSIGN_SSO_SECRET_KEY'
export const SSO_PREVIOUS_KEYS_ENV = 'QUILLSIGN_SSO_SECRET_KEY_PREVIOUS'
export const SSO_KEY_MISSING_MESSAGE = `Single sign-on is not set up on this server: the operator must set ${SSO_KEY_ENV}.`

interface Key { kid: string; key: Buffer }

export interface SecretBox {
  /** false when no key is configured (production): saving a connection fails with a clear message. */
  readonly configured: boolean
  /** True when the key is the built-in development key (never in production). */
  readonly devKey: boolean
  seal(plain: string, aad: string): string
  /** `stale` = opened with a previous key; the caller should re-seal. */
  open(sealed: string, aad: string): { plain: string; stale: boolean }
}

function parseKey(raw: string): Buffer {
  const v = raw.trim()
  const buf = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64url')
  if (buf.length !== 32) throw new Error(`${SSO_KEY_ENV} must be 32 bytes, as base64 or 64 hex characters (generate one with: openssl rand -base64 32).`)
  return buf
}

const toKey = (key: Buffer): Key => ({ key, kid: createHash('sha256').update(key).digest('hex').slice(0, 8) })

export function loadSecretBox(env: Record<string, string | undefined>, production: boolean): SecretBox {
  const primaryRaw = env[SSO_KEY_ENV]
  const devKey = !primaryRaw && !production
  const primary = primaryRaw ? toKey(parseKey(primaryRaw)) : devKey ? toKey(createHash('sha256').update('quillsign-dev-sso-secret-key').digest()) : null
  const previous = (env[SSO_PREVIOUS_KEYS_ENV] ?? '')
    .split(',')
    .filter((s) => s.trim())
    .map((s) => toKey(parseKey(s)))
  const keys = [primary, ...previous].filter((k): k is Key => k !== null)

  return {
    configured: primary !== null,
    devKey,
    seal(plain, aad) {
      if (!primary) {
        throw new AppError('invalid_state', SSO_KEY_MISSING_MESSAGE)
      }
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', primary.key, iv)
      cipher.setAAD(Buffer.from(aad))
      const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final(), cipher.getAuthTag()])
      return `v1.${primary.kid}.${iv.toString('base64url')}.${ct.toString('base64url')}`
    },
    open(sealed, aad) {
      const [v, kid, ivB64, ctB64] = sealed.split('.')
      const k = keys.find((x) => x.kid === kid)
      if (v !== 'v1' || !k || !ivB64 || !ctB64) throw new Error('SSO secret was sealed with an unknown key')
      const data = Buffer.from(ctB64, 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', k.key, Buffer.from(ivB64, 'base64url'))
      decipher.setAAD(Buffer.from(aad))
      decipher.setAuthTag(data.subarray(data.length - 16))
      const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString('utf8')
      return { plain, stale: k !== primary }
    },
  }
}
