import type { WorkspaceRole } from '@quillsign/core'
import type { Config } from './config'
import type { Db } from './db'
import type { Hooks } from './hooks'
import type { Logger } from './logger'
import type { Mailer } from './mail/index'
import type { SecretBox } from './secret-box'
import type { Storage } from './storage/index'

/** Everything a request handler or job needs. Built once in main.ts; replaced in tests (createTestApp). */
export interface Deps {
  config: Config
  db: Db
  storage: Storage
  mailer: Mailer
  /** Always use this instead of new Date() so tests control time. */
  clock: () => Date
  hooks: Hooks
  log: Logger
  /** Instance key (QUILLSIGN_SECRET_KEY) for secrets stored encrypted at rest: webhook, SIEM and SSO secrets. */
  secrets: SecretBox
}

/** Who is making the request (set by the auth session middleware, modules/auth/middleware.ts). */
export interface AuthContext {
  userId: string
  email: string
  name: string
  isInstanceAdmin: boolean
  /** sha256 id of the session row; null for API-key requests. */
  sessionId: string | null
  csrfToken: string | null
  apiKeyId: string | null
  /** Active workspace and the user's role in it. */
  workspaceId: string
  role: WorkspaceRole
}

export interface AppVariables {
  deps: Deps
  requestId: string
  clientIp: string | null
  /** null = anonymous. Use requireUser() to get a non-null value. */
  auth: AuthContext | null
  /**
   * Set only on the HTML of an embedded signer page (signing/frame-policy.ts): origins allowed to frame it.
   * securityHeaders turns it into CSP frame-ancestors; everything else stays frame-ancestors 'none' + X-Frame-Options DENY.
   */
  frameAncestors?: string[]
}

export type AppEnv = { Variables: AppVariables }
