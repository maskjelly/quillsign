// Minimal typed client for the Quillsign REST API (docs/ARCHITECTURE.md §10), on Node fetch.
// Keeps its own cookie jar and sends X-CSRF-Token + Origin on mutations, like the web app does.
import { randomUUID } from 'node:crypto'
import type { AuthSession } from '@quillsign/core'
import { instanceInfo } from './instance.ts'

export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly body: unknown
  constructor(method: string, path: string, status: number, body: unknown) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error
    super(`${method} ${path} -> ${status}${err ? ` ${err.code}: ${err.message}` : ''}`)
    this.status = status
    this.code = err?.code
    this.body = body
  }
}

export interface RequestOptions {
  json?: unknown
  body?: BodyInit
  headers?: Record<string, string>
}

export class ApiClient {
  readonly baseURL: string
  readonly cookies = new Map<string, string>()
  csrfToken: string | null = null

  constructor(baseURL: string = instanceInfo().baseURL) {
    this.baseURL = baseURL.replace(/\/+$/, '')
  }

  /** Raw request: returns the Response whatever its status. */
  async fetch(method: string, path: string, opts: RequestOptions = {}): Promise<Response> {
    const headers: Record<string, string> = { ...opts.headers }
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    if (method !== 'GET' && method !== 'HEAD') {
      headers.origin ??= new URL(this.baseURL).origin
      if (this.csrfToken) headers['x-csrf-token'] ??= this.csrfToken
    }
    let body = opts.body
    if (opts.json !== undefined) {
      headers['content-type'] ??= 'application/json'
      body = JSON.stringify(opts.json)
    }
    const res = await fetch(this.baseURL + path, { method, headers, body, redirect: 'manual' })
    this.storeCookies(res)
    return res
  }

  /** JSON request; throws ApiError on a non-2xx status. 204 resolves to undefined. */
  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const res = await this.fetch(method, path, opts)
    const text = await res.text()
    const data: unknown = text ? safeJson(text) : undefined
    if (!res.ok) throw new ApiError(method, path, res.status, data)
    return data as T
  }

  get<T>(path: string) {
    return this.request<T>('GET', path)
  }
  post<T>(path: string, json: unknown = {}) {
    return this.request<T>('POST', path, { json })
  }
  put<T>(path: string, json: unknown) {
    return this.request<T>('PUT', path, { json })
  }
  patch<T>(path: string, json: unknown) {
    return this.request<T>('PATCH', path, { json })
  }
  delete<T>(path: string) {
    return this.request<T>('DELETE', path)
  }

  /** Download bytes (PDFs). Throws ApiError on a non-2xx status. */
  async bytes(path: string): Promise<Uint8Array> {
    const res = await this.fetch('GET', path)
    if (!res.ok) throw new ApiError('GET', path, res.status, safeJson(await res.text()))
    return new Uint8Array(await res.arrayBuffer())
  }

  private storeCookies(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';')
      const eq = pair?.indexOf('=') ?? -1
      if (!pair || eq < 1) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (value === '' || /max-age=0/i.test(line)) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** A signed-in API client (sender). */
export class SignedInClient extends ApiClient {
  session!: AuthSession
  email!: string
  password!: string

  get user() {
    return this.session.user
  }
  get workspaceId() {
    return this.session.activeWorkspaceId
  }
  /** Value of the qs_session cookie (to sign a browser in, see signInBrowser). */
  get sessionCookie(): string {
    const v = this.cookies.get('qs_session')
    if (!v) throw new Error('no qs_session cookie')
    return v
  }

  adopt(session: AuthSession) {
    this.session = session
    this.csrfToken = session.csrfToken
    return this
  }
}

/** A unique, valid, lowercase address on example.com (short, so it reads well in screenshots). */
export function uniqueEmail(prefix = 'e2e'): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.com`.toLowerCase()
}

export const DEFAULT_PASSWORD = 'correct horse battery staple'

export interface SignupInput {
  name?: string
  email?: string
  password?: string
  baseURL?: string
}

/** POST /api/auth/signup with a fresh unique account; returns a signed-in client. */
export async function signup(input: SignupInput = {}): Promise<SignedInClient> {
  const client = new SignedInClient(input.baseURL)
  const email = (input.email ?? uniqueEmail('sender')).toLowerCase()
  const password = input.password ?? DEFAULT_PASSWORD
  const session = await client.post<AuthSession>('/api/auth/signup', { name: input.name ?? 'Avery Sender', email, password })
  client.email = email
  client.password = password
  return client.adopt(session)
}

/** POST /api/auth/login for an existing account. */
export async function login(email: string, password: string = DEFAULT_PASSWORD, baseURL?: string): Promise<SignedInClient> {
  const client = new SignedInClient(baseURL)
  const session = await client.post<AuthSession>('/api/auth/login', { email, password })
  client.email = email.toLowerCase()
  client.password = password
  return client.adopt(session)
}
