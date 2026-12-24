import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import { FEATURE_KEYS, type FeatureKey } from '@quillsign/core/plans'
import { z } from 'zod'

// Offline-verifiable self-host license keys (docs/ARCHITECTURE.md §9.2, task #10).
// Format: qsl1.<base64url(payload JSON)>.<base64url(Ed25519 signature)>
// The signature covers the ASCII bytes of "qsl1.<payload b64url>" (version prefix included, so a
// signature can never be replayed under another format version). No phone-home: verification needs
// only the public key compiled into this package.

export const LICENSE_PREFIX = 'qsl1'

const isoDate = z.iso.datetime({ offset: true })
export const licensePayloadSchema = z
  .object({
    /** Optional license id for support lookups. */
    id: z.string().min(1).max(64).optional(),
    licensee: z.string().trim().min(1).max(200),
    plan: z.literal('enterprise'),
    seats: z.number().int().positive().max(1_000_000),
    /** When present, the license grants only these commercial features (otherwise every enterprise feature). */
    features: z.array(z.enum(FEATURE_KEYS)).optional(),
    issuedAt: isoDate,
    expiresAt: isoDate,
  })
  .strict()

export type LicensePayload = z.infer<typeof licensePayloadSchema>

export type LicenseCheck =
  | { status: 'valid'; payload: LicensePayload }
  | { status: 'expired'; payload: LicensePayload }
  | { status: 'not_yet_valid'; payload: LicensePayload }
  | { status: 'invalid'; reason: string }

const b64url = (buf: Uint8Array) => Buffer.from(buf).toString('base64url')

/** Accepts a PEM public key or base64 SPKI DER (the form printed by `license:keygen`). */
export function loadPublicKey(key: string): KeyObject {
  const trimmed = key.trim()
  return trimmed.startsWith('-----BEGIN')
    ? createPublicKey(trimmed)
    : createPublicKey({ key: Buffer.from(trimmed, 'base64'), format: 'der', type: 'spki' })
}

export function encodeLicense(payload: LicensePayload, privateKeyPem: string): string {
  const parsed = licensePayloadSchema.parse(payload)
  const body = `${LICENSE_PREFIX}.${b64url(Buffer.from(JSON.stringify(parsed), 'utf8'))}`
  const signature = sign(null, Buffer.from(body, 'ascii'), createPrivateKey(privateKeyPem))
  return `${body}.${b64url(signature)}`
}

/** Verify signature (against any trusted key), payload shape and validity window. Never throws. */
export function checkLicense(licenseKey: string, trustedKeys: KeyObject[], now: Date): LicenseCheck {
  const parts = licenseKey.trim().split('.')
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX || !parts[1] || !parts[2]) {
    return { status: 'invalid', reason: 'the key is not in the qsl1 format' }
  }
  const [prefix, payloadB64, sigB64] = parts as [string, string, string]
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
    return { status: 'invalid', reason: 'the key contains invalid characters' }
  }
  const signed = Buffer.from(`${prefix}.${payloadB64}`, 'ascii')
  const signature = Buffer.from(sigB64, 'base64url')
  const trusted = trustedKeys.some((key) => {
    try {
      return verify(null, signed, key, signature)
    } catch {
      return false
    }
  })
  if (!trusted) return { status: 'invalid', reason: 'the signature does not match a Quillsign signing key' }

  let raw: unknown
  try {
    raw = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
  } catch {
    return { status: 'invalid', reason: 'the payload is not valid JSON' }
  }
  const parsed = licensePayloadSchema.safeParse(raw)
  if (!parsed.success) return { status: 'invalid', reason: 'the payload is not a Quillsign license' }
  const payload = parsed.data
  if (now.getTime() < Date.parse(payload.issuedAt)) return { status: 'not_yet_valid', payload }
  if (now.getTime() >= Date.parse(payload.expiresAt)) return { status: 'expired', payload }
  return { status: 'valid', payload }
}

/** Feature adjustments for a license scoped with `features` (all commercial features off except the listed ones). */
export function licenseFeatureOverrides(payload: LicensePayload, commercial: readonly FeatureKey[]): Partial<Record<FeatureKey, boolean>> | undefined {
  if (!payload.features) return undefined
  return Object.fromEntries(commercial.map((k) => [k, payload.features!.includes(k)]))
}
