import type { ApiError, ErrorCode } from '@quillsign/core'

/**
 * Typed fetch wrapper for the Quillsign API (docs/ARCHITECTURE.md §12).
 * - same-origin cookies (session cookie qs_session, signer cookie qs_signer)
 * - X-CSRF-Token on every mutation, from the current AuthSession (kept in memory only)
 * - non-2xx responses throw ApiClientError carrying the ApiError code/message/details
 */
export class ApiClientError extends Error {
  readonly status: number
  readonly code: ErrorCode
  readonly details: unknown

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiClientError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const API_BASE = '/api'

let csrfToken: string | null = null
/** Called by the session provider whenever an AuthSession arrives (signup/login/me) or on logout. */
export function setCsrfToken(token: string | null) {
  csrfToken = token
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Query = Record<string, string | number | boolean | null | undefined>

export interface RequestOptions {
  query?: Query
  signal?: AbortSignal
  headers?: Record<string, string>
}

export function buildUrl(path: string, query?: Query): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  const s = qs.toString()
  return `${API_BASE}${path}${s ? `?${s}` : ''}`
}

/** Encode one path segment (ids, tokens). Never interpolate raw values into API paths. */
export const seg = (value: string) => encodeURIComponent(value)

async function request<T>(method: Method, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers }
  const init: RequestInit = { method, credentials: 'same-origin', headers, signal: opts.signal }
  if (method !== 'GET') {
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken
    if (body instanceof FormData) init.body = body
    else if (body instanceof Blob) {
      // Raw upload (e.g. a PDF for the seal check): sent as-is with the blob's own type.
      if (body.type) headers['Content-Type'] = body.type
      init.body = body
    }
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
  }
  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), init)
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiClientError(0, 'internal', 'Could not reach Quillsign. Check your connection and try again.')
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown = undefined
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = undefined
    }
  }
  if (!res.ok) {
    const err = (data as Partial<ApiError> | undefined)?.error
    throw new ApiClientError(
      res.status,
      err?.code ?? (res.status === 404 ? 'not_found' : 'internal'),
      err?.message ?? `Request failed (${res.status}).`,
      err?.details,
    )
  }
  return data as T
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('POST', path, body ?? {}, opts),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PUT', path, body ?? {}, opts),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('PATCH', path, body ?? {}, opts),
  /** `body` is optional: a few DELETE routes take one (e.g. a legal hold release reason). */
  del: <T = void>(path: string, opts?: RequestOptions, body?: unknown) => request<T>('DELETE', path, body, opts),
}

export function isApiClientError(err: unknown, code?: ErrorCode): err is ApiClientError {
  return err instanceof ApiClientError && (code === undefined || err.code === code)
}
