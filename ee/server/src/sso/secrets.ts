import { LEGACY_SSO_KEY_ENV, LEGACY_SSO_PREVIOUS_KEYS_ENV, loadSecretBox as loadInstanceSecretBox, SECRET_KEY_ENV, type SecretBox } from '@quillsign/server/plugin-api'

// Sealing SSO client secrets at rest (task #99), now on the shared instance key (task #188, platform/secret-box.ts):
//   QUILLSIGN_SECRET_KEY                instance key (32 bytes, base64/base64url or hex). Required in production.
//   QUILLSIGN_SSO_SECRET_KEY            the original SSO-only name, still honoured: it is the key when QUILLSIGN_SECRET_KEY
//                                       is unset, and an accepted old key when both are set (secrets re-seal on next sign-in).
//   QUILLSIGN_SECRET_KEY_PREVIOUS / QUILLSIGN_SSO_SECRET_KEY_PREVIOUS  comma-separated old keys (rotation).
// Sealed format unchanged: v1.<kid>.<iv>.<ct||tag>, the connection id bound as AAD.

export type { SecretBox }
export const SSO_KEY_ENV = LEGACY_SSO_KEY_ENV
export const SSO_PREVIOUS_KEYS_ENV = LEGACY_SSO_PREVIOUS_KEYS_ENV
export const SSO_KEY_MISSING_MESSAGE = `Single sign-on is not set up on this server: the operator must set ${SECRET_KEY_ENV} (or the older ${LEGACY_SSO_KEY_ENV}).`

export function loadSecretBox(env: Record<string, string | undefined>, production: boolean): SecretBox {
  return loadInstanceSecretBox(env, { production, missingMessage: SSO_KEY_MISSING_MESSAGE })
}
