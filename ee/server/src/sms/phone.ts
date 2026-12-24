// Phone numbers for SMS verification: E.164 only (+ country code, 8-15 digits). We accept common
// human formatting (spaces, dashes, dots, parentheses, a leading 00) and store the canonical form.

export const E164_RE = /^\+[1-9]\d{7,14}$/

/** Canonical E.164, or null when the input is not an international number. */
export function normalizePhone(input: string): string | null {
  let s = input.trim().replace(/[\s().-]/g, '')
  if (s.startsWith('00')) s = `+${s.slice(2)}`
  return E164_RE.test(s) ? s : null
}

/**
 * Masked form for API responses, audit events and logs: country prefix + last 4 digits.
 * '+14155550123' -> '+1 ••••••0123', '+447700900123' -> '+44 ••••••0123'. The full number never leaves the server
 * except toward the SMS provider.
 */
export function maskPhone(e164: string): string {
  const digits = e164.replace(/^\+/, '')
  const cc = digits.startsWith('1') || digits.startsWith('7') ? digits.slice(0, 1) : digits.slice(0, 2)
  const last4 = digits.slice(-4)
  const hidden = Math.max(0, digits.length - cc.length - last4.length)
  return `+${cc} ${'•'.repeat(hidden)}${last4}`
}
