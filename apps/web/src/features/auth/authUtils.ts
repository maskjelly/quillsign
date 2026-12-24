import type { ValidationIssue } from '@quillsign/core'
import { isApiClientError } from '../../lib/api'

/** Mirrors LIMITS.passwordMin in @quillsign/core/api/schemas (not imported to keep zod out of this chunk). */
export const PASSWORD_MIN = 10

/** Only same-origin app paths are allowed as ?next= targets (no open redirects). */
export function safeNext(raw: string | null, fallback = '/dashboard'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback
  if (/^\/(login|signup|reset)(\/|\?|$)/.test(raw)) return fallback
  return raw
}

/** Field errors from a 422 validation_failed body, keyed by the first path segment. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!isApiClientError(err, 'validation_failed') || !Array.isArray(err.details)) return {}
  const out: Record<string, string> = {}
  for (const issue of err.details as ValidationIssue[]) {
    const key = String(issue.path ?? '').split('.')[0] || '_'
    if (!out[key]) out[key] = issue.message
  }
  return out
}

/** One calm sentence for the card-level Notice. */
export function authErrorMessage(err: unknown, fallback = 'Something went wrong. Try again in a moment.'): string {
  if (!isApiClientError(err)) return fallback
  switch (err.code) {
    case 'rate_limited':
      return 'Too many attempts. Wait a minute, then try again.'
    case 'csrf_failed':
      return 'Your session changed in another tab. Reload the page and try again.'
    case 'internal':
      return err.status === 0 ? err.message : fallback
    default:
      return err.message || fallback
  }
}

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
