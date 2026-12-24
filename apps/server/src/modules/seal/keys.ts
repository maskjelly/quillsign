import { generateKeyPair, randomBytes, X509Certificate } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { and, eq } from 'drizzle-orm'
import forge from 'node-forge'
import type { Deps } from '../../platform/context'
import type { SealCredentials, SealInfo } from './pades'
import { sealKeys } from './schema'

// Seal key management. Order of preference:
//   1. QUILLSIGN_SEAL_P12 (file path, or the .p12 itself as base64) + QUILLSIGN_SEAL_P12_PASSWORD: an operator-supplied
//      (ideally CA-issued, document-signing) RSA certificate and key. Read once per process.
//   2. Otherwise a self-signed "Quillsign Document Seal" certificate (RSA-3072, 10 years), generated on first use and
//      stored in seal_keys with the private key sealed by the instance secret box.
// Without either (production with no QUILLSIGN_SECRET_KEY), completion goes on unsealed and logs an error.
//
// Instance-key rotation (task #241): a stored key still sealed under a QUILLSIGN_SECRET_KEY_PREVIOUS key is re-sealed
// under the active key at boot (migrateSealKeys) and on first use (compare-and-set, idempotent, multi-process safe), so
// the previous key can be retired once migrateSealKeys reports `stale: 0`. A key no configured key can open is never
// replaced: the old certificate stays published for verification and completion goes on unsealed (logged).

export const SEAL_P12_ENV = 'QUILLSIGN_SEAL_P12'
export const SEAL_P12_PASSWORD_ENV = 'QUILLSIGN_SEAL_P12_PASSWORD'
export const SEAL_COMMON_NAME = 'Quillsign Document Seal'
const ROW_ID = 'default'
const aad = (id: string) => `seal_keys:${id}:private_key`

export interface SealIdentity {
  credentials: SealCredentials
  /** SHA-256 of the leaf certificate DER, lowercase hex. */
  certSha256: string
  source: 'p12' | 'self_signed'
}

export function sealInfo(deps: Pick<Deps, 'config'>): SealInfo {
  return {
    name: 'Quillsign',
    reason: 'Sealed by Quillsign: document integrity',
    location: deps.config.appUrl,
    contactInfo: `${deps.config.appUrl}/verify`,
  }
}

export function certSha256Of(certPem: string): string {
  return new X509Certificate(certPem).fingerprint256.replaceAll(':', '').toLowerCase()
}

/** Parse an RSA PKCS#12 (raw DER bytes). Exported for tests. */
export function credentialsFromP12(der: Buffer, password: string): SealCredentials {
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der.toString('binary')), password)
  const keyBag =
    p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag! })[forge.pki.oids.pkcs8ShroudedKeyBag!]?.[0] ??
    p12.getBags({ bagType: forge.pki.oids.keyBag! })[forge.pki.oids.keyBag!]?.[0]
  if (!keyBag?.key) throw new Error(`${SEAL_P12_ENV}: no RSA private key found (only RSA keys are supported)`)
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag! })[forge.pki.oids.certBag!] ?? []).flatMap((b) => (b.cert ? [b.cert] : []))
  const key = keyBag.key as forge.pki.rsa.PrivateKey
  // The leaf is the certificate whose public key matches the private key.
  const leaf = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n?.equals(key.n))
  if (!leaf) throw new Error(`${SEAL_P12_ENV}: no certificate matches the private key`)
  return {
    keyPem: forge.pki.privateKeyToPem(key),
    certPem: forge.pki.certificateToPem(leaf),
    chainPem: certs.filter((c) => c !== leaf).map((c) => forge.pki.certificateToPem(c)),
  }
}

function p12FromEnv(env: NodeJS.ProcessEnv): SealCredentials | null {
  const raw = env[SEAL_P12_ENV]?.trim()
  if (!raw) return null
  const der = existsSync(raw) ? readFileSync(raw) : Buffer.from(raw, 'base64')
  return credentialsFromP12(der, env[SEAL_P12_PASSWORD_ENV] ?? '')
}

/** A fresh self-signed seal certificate (RSA-3072, SHA-256, 10 years). */
export async function generateSelfSignedSeal(now: Date): Promise<SealCredentials> {
  const { publicKey, privateKey } = await promisify(generateKeyPair)('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const cert = forge.pki.createCertificate()
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey)
  cert.serialNumber = `01${randomBytes(15).toString('hex')}`
  cert.validity.notBefore = new Date(now.getTime() - 60_000)
  cert.validity.notAfter = new Date(now.getTime() + 10 * 365 * 24 * 3600_000)
  const subject = [
    { name: 'commonName', value: SEAL_COMMON_NAME },
    { name: 'organizationName', value: 'Quillsign' },
  ]
  cert.setSubject(subject)
  cert.setIssuer(subject)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ])
  cert.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create())
  return { keyPem: privateKey, certPem: forge.pki.certificateToPem(cert), chainPem: [] }
}

const readRow = async (deps: Pick<Deps, 'db'>) => (await deps.db.select().from(sealKeys).where(eq(sealKeys.id, ROW_ID)).limit(1))[0]

type SealKeyRow = typeof sealKeys.$inferSelect

/**
 * Open a stored seal key. Re-seals it under the active key when it was opened with a previous one (compare-and-set
 * on the old ciphertext, so concurrent processes cannot clobber each other). Returns null (logged) when no
 * configured key can open it.
 */
async function openRow(deps: Pick<Deps, 'db' | 'secrets' | 'log'>, row: SealKeyRow): Promise<{ keyPem: string; resealed: boolean } | null> {
  let opened: { plain: string; stale: boolean }
  try {
    opened = deps.secrets.open(row.privateKeySealed, aad(row.id))
  } catch (err) {
    deps.log.error(
      'document seal key cannot be opened with QUILLSIGN_SECRET_KEY or QUILLSIGN_SECRET_KEY_PREVIOUS: completed PDFs are not sealed until the key that sealed it is restored (the certificate stays published for verification)',
      { certSha256: row.certSha256, err: String(err) },
    )
    return null
  }
  if (!opened.stale) return { keyPem: opened.plain, resealed: false }
  await deps.db
    .update(sealKeys)
    .set({ privateKeySealed: deps.secrets.seal(opened.plain, aad(row.id)) })
    .where(and(eq(sealKeys.id, row.id), eq(sealKeys.privateKeySealed, row.privateKeySealed)))
  return { keyPem: opened.plain, resealed: true }
}

/**
 * Re-seal stored seal keys still sealed under a previous instance key (boot, idempotent). `stale` counts keys
 * that no configured key opens; retire a previous key only when this reports `resealed: 0, stale: 0`.
 */
export async function migrateSealKeys(deps: Pick<Deps, 'db' | 'secrets' | 'log'>): Promise<{ resealed: number; stale: number }> {
  if (!deps.secrets.configured) return { resealed: 0, stale: 0 }
  let resealed = 0
  let stale = 0
  for (const row of await deps.db.select().from(sealKeys)) {
    const r = await openRow(deps, row)
    if (!r) stale++
    else if (r.resealed) resealed++
  }
  if (resealed) deps.log.info('document seal key re-sealed under the active instance key', { resealed })
  return { resealed, stale }
}

async function storedSelfSigned(deps: Deps): Promise<SealIdentity | null> {
  let row = await readRow(deps)
  if (!row) {
    if (!deps.secrets.configured) return null
    const fresh = await generateSelfSignedSeal(deps.clock())
    // Two processes may race on first use: the first insert wins and everyone reads it back.
    await deps.db
      .insert(sealKeys)
      .values({
        id: ROW_ID,
        certPem: fresh.certPem,
        privateKeySealed: deps.secrets.seal(fresh.keyPem, aad(ROW_ID)),
        certSha256: certSha256Of(fresh.certPem),
        createdAt: deps.clock(),
      })
      .onConflictDoNothing()
    row = await readRow(deps)
    if (!row) return null
    deps.log.info('generated self-signed document seal certificate', { certSha256: row.certSha256 })
  }
  // An unreadable key is never replaced (that would orphan every document sealed with it): seal nothing instead.
  const opened = await openRow(deps, row)
  if (!opened) return null
  return { credentials: { keyPem: opened.keyPem, certPem: row.certPem, chainPem: [] }, certSha256: row.certSha256, source: 'self_signed' }
}

export interface SealCertificate {
  certPem: string
  chainPem: string[]
  certSha256: string
  source: SealIdentity['source']
}

/**
 * The instance's public seal certificate, for verification. Does not need the private key: a stored certificate is
 * published even when its key cannot be opened. Generates the self-signed seal on first use like sealIdentity.
 */
export async function sealCertificate(deps: Deps, env: NodeJS.ProcessEnv = process.env): Promise<SealCertificate | null> {
  const p12 = p12FromEnv(env)
  if (p12) return { certPem: p12.certPem, chainPem: p12.chainPem, certSha256: certSha256Of(p12.certPem), source: 'p12' }
  const row = await readRow(deps)
  if (row) return { certPem: row.certPem, chainPem: [], certSha256: row.certSha256, source: 'self_signed' }
  const identity = await sealIdentity(deps, env)
  return identity && { certPem: identity.credentials.certPem, chainPem: identity.credentials.chainPem, certSha256: identity.certSha256, source: identity.source }
}

// Keyed by Deps, and recomputed if its secret box is swapped (tests, key reload).
const cache = new WeakMap<Deps, { secrets: Deps['secrets']; p: Promise<SealIdentity | null> }>()

/**
 * The instance's seal identity (cached per Deps), or null when sealing is impossible (no P12, no secret key, or a
 * stored key no configured key opens). A failed lookup is not cached, so the next completion tries again.
 */
export function sealIdentity(deps: Deps, env: NodeJS.ProcessEnv = process.env): Promise<SealIdentity | null> {
  const hit = cache.get(deps)
  if (hit && hit.secrets === deps.secrets) return hit.p
  const p = (async () => {
    const p12 = p12FromEnv(env)
    if (p12) return { credentials: p12, certSha256: certSha256Of(p12.certPem), source: 'p12' as const }
    return storedSelfSigned(deps)
  })()
  p.catch(() => cache.delete(deps))
  cache.set(deps, { secrets: deps.secrets, p })
  return p
}
