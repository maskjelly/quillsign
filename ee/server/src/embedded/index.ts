import type { AppEnv, Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import { embeddedRoutes } from './routes'
import { embeddedSessions, embeddedSettings } from './schema'
import { createFrameOriginsHook } from './service'

// Embedded signing (task #110, docs/EMBEDDING.md): API at /api/ee/embedded, and hooks.embeddedFrameOrigins, which
// the community signer page uses for its CSP frame-ancestors and its postMessage targets.

export const embeddedSchema = { embeddedSettings, embeddedSessions }

export function registerEmbedded(app: Hono<AppEnv>, deps: Deps): void {
  deps.hooks.embeddedFrameOrigins = createFrameOriginsHook(deps)
  app.route('/api/ee/embedded', embeddedRoutes(deps))
}
