import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createdAt } from '../../db/columns'

// Owner: seal module (PAdES document seal). One row: the instance's self-signed seal key, generated on first use
// when no QUILLSIGN_SEAL_P12 is configured. The private key is sealed with the instance secret box (AAD binds the
// row id), so a database dump alone cannot forge seals.
export const sealKeys = sqliteTable('seal_keys', {
  id: text('id').primaryKey(),
  certPem: text('cert_pem').notNull(),
  /** PKCS#8 PEM, secret-box sealed (platform/secret-box.ts) with AAD `seal_keys:<id>:private_key`. */
  privateKeySealed: text('private_key_sealed').notNull(),
  /** SHA-256 of the certificate DER, lowercase hex. */
  certSha256: text('cert_sha256').notNull(),
  createdAt: createdAt(),
})
