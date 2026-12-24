import { ERROR_STATUS, type ApiError, type ErrorCode, type ValidationIssue } from '@quillsign/core'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AppEnv } from './context'

/**
 * Throw from anywhere in a request to produce an ApiError response (docs/ARCHITECTURE.md §10).
 * The HTTP status always comes from ERROR_STATUS[code].
 */
export class AppError extends Error {
  readonly code: ErrorCode
  readonly status: number
  readonly details: unknown
  readonly headers: Record<string, string>

  constructor(code: ErrorCode, message: string, details?: unknown, headers: Record<string, string> = {}) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.status = ERROR_STATUS[code]
    this.details = details
    this.headers = headers
  }
}

export const notFound = (what = 'Not found.') => new AppError('not_found', what)
export const invalidState = (message: string) => new AppError('invalid_state', message)
export const validationFailed = (issues: ValidationIssue[], message = 'Some fields are not valid.') =>
  new AppError('validation_failed', message, issues)

export function errorBody(code: ErrorCode, message: string, details?: unknown): ApiError {
  return details === undefined ? { error: { code, message } } : { error: { code, message, details } }
}

const STATUS_FALLBACK: Partial<Record<number, ErrorCode>> = {
  400: 'bad_request', 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found', 409: 'conflict',
  413: 'payload_too_large', 415: 'unsupported_media_type', 422: 'validation_failed', 429: 'rate_limited',
}

/** app.onError: every thrown error becomes an ApiError JSON body. Unknown errors are logged and hidden. */
export function handleError(err: Error, c: Context<AppEnv>) {
  if (err instanceof AppError) {
    for (const [k, v] of Object.entries(err.headers)) c.header(k, v)
    return c.json(errorBody(err.code, err.message, err.details), err.status as ContentfulStatusCode)
  }
  if (err instanceof HTTPException) {
    const code = STATUS_FALLBACK[err.status] ?? 'internal'
    return c.json(errorBody(code, err.message || 'Request failed.'), ERROR_STATUS[code] as ContentfulStatusCode)
  }
  const log = c.get('deps')?.log
  log?.error('unhandled error', { err, method: c.req.method, requestId: c.get('requestId') })
  return c.json(errorBody('internal', 'Something went wrong on our side. Please try again.'), 500)
}

/** app.notFound for /api/*: JSON 404 in the ApiError shape. */
export function handleNotFound(c: Context<AppEnv>) {
  return c.json(errorBody('not_found', 'No such API endpoint.'), 404)
}
