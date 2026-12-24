// Prefixed random ids (docs/ARCHITECTURE.md §3.1): prefix + '_' + 26 chars Crockford base32 of 16 CSPRNG bytes.

export type IdPrefix =
  | 'usr' | 'ses' | 'ws' | 'mem' | 'env' | 'doc' | 'rcp' | 'fld' | 'sig' | 'tok' | 'ssn' | 'cns' | 'evt'
  | 'key' | 'fil' | 'sub'
  | 'tpl' | 'tdc' | 'trl' | 'tfl' // templates, template documents/roles/fields (task #23)
  | 'rms' // automatic reminder sends (task #24)
  | 'bks' | 'bkr' | 'bke' // ee bulk send batches, rows, batch events (task #60)
  | 'smc' | 'smu' // ee SMS verification codes, SMS usage records (task #109)
  | 'ssc' | 'ssd' | 'ssi' // ee SSO connections, domains, identity links (task #99)
  | 'inv' | 'tae' // ee team invitations, team membership audit events (task #59)
  | 'rpl' | 'lgh' // ee retention policy versions, legal holds (task #100)
  | 'ems' // ee embedded signing sessions (task #110)
  | 'whk' | 'whev' | 'whd' // webhook endpoints, events, deliveries (task #105)
  | 'oae' | 'oas' // ee org audit events, SIEM sinks (task #101)

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz'

/** Encode bytes as lowercase Crockford base32 (no padding). 16 bytes -> 26 chars. */
export function base32Crockford(bytes: Uint8Array): string {
  let out = ''
  let buffer = 0
  let bits = 0
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += CROCKFORD[(buffer >>> (bits - 5)) & 31]
      bits -= 5
    }
    buffer &= (1 << bits) - 1
  }
  if (bits > 0) out += CROCKFORD[(buffer << (5 - bits)) & 31]
  return out
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length))
}

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${base32Crockford(randomBytes(16))}`
}

/** Unpadded base64url, used for tokens (32 random bytes -> 43 chars). */
export function base64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A 256-bit unguessable token, base64url (signer links, sessions, reset tokens). */
export function randomToken(byteLength = 32): string {
  return base64Url(randomBytes(byteLength))
}
