import { resolveTxt as dnsResolveTxt } from 'node:dns/promises'

// Email domain handling for SSO (task #99). A connection's domains take effect only after the workspace proves
// control: a DNS TXT record `_quillsign-verification.<domain>` containing `quillsign-verification=<token>`.
// Without this, any workspace could claim someone else's domain, take over its accounts through its own IdP,
// or lock its users out of password sign-in.

export type ResolveTxt = (hostname: string) => Promise<string[][]>
export const defaultResolveTxt: ResolveTxt = (h) => dnsResolveTxt(h)

export const MAX_DOMAINS_PER_CONNECTION = 20
export const TXT_PREFIX = '_quillsign-verification'
export const TXT_VALUE_PREFIX = 'quillsign-verification='

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** Lowercase ASCII (punycode) domain, or null when `input` is not a plausible registrable host name. */
export function normalizeDomain(input: string): string | null {
  const raw = input.trim().toLowerCase().replace(/\.$/, '')
  if (!raw || raw.includes('/') || raw.includes('@') || raw.includes(':')) return null
  let host: string
  try {
    host = new URL(`http://${raw}`).hostname
  } catch {
    return null
  }
  return DOMAIN_RE.test(host) ? host : null
}

/** The domain part of a normalized email address, or null. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@')
  return at > 0 ? normalizeDomain(email.slice(at + 1)) : null
}

export const txtRecordName = (domain: string) => `${TXT_PREFIX}.${domain}`
export const txtRecordValue = (token: string) => `${TXT_VALUE_PREFIX}${token}`

/** True when the TXT record holds the token. DNS failures count as "not found". */
export async function hasVerificationRecord(resolveTxt: ResolveTxt, domain: string, token: string): Promise<boolean> {
  let records: string[][]
  try {
    records = await resolveTxt(txtRecordName(domain))
  } catch {
    return false
  }
  const want = txtRecordValue(token)
  return records.some((chunks) => chunks.join('').trim() === want)
}
