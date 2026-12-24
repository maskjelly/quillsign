import type { KeyObject } from 'node:crypto'
import { loadPublicKey } from './license'

// License signing public keys (Ed25519, base64 SPKI DER).
//
// PRODUCTION_PUBLIC_KEY: the key Quillsign signs customer licenses with. Its private half never lives in
// this repository. Until the release owner generates it (`pnpm --filter @quillsign/ee-server license:keygen`,
// keep the private key in the company secret store, paste the public key here), production builds
// accept no license and run as Community with a warning.
export const PRODUCTION_PUBLIC_KEY: string | null = null

// DEV_PUBLIC_KEY: matches ee/server/dev/license-dev.private.pem, which IS committed so anyone can issue
// development licenses. It is trusted only when NODE_ENV is not production.
export const DEV_PUBLIC_KEY = 'MCowBQYDK2VwAyEAjkZYSoLpL+++g7izN5dF9w8ap+jhkWIzCWNfwKMHJ5A='

/**
 * Keys a license may be signed with. Production: only the production key. Elsewhere: production + dev +
 * QUILLSIGN_LICENSE_PUBLIC_KEY (config.licensePublicKey is already forced to null in production).
 */
export function trustedLicenseKeys(opts: { isProduction: boolean; overridePublicKey: string | null }): KeyObject[] {
  const keys = [PRODUCTION_PUBLIC_KEY]
  if (!opts.isProduction) keys.push(DEV_PUBLIC_KEY, opts.overridePublicKey)
  return keys.filter((k): k is string => !!k).map(loadPublicKey)
}
