import { createRouter } from '../../platform/router'

// /api/api-keys (docs/ARCHITECTURE.md §10.8, v1.x). Owner: task #41. Session-only (no API-key auth here).
export function apikeysRoutes() {
  const r = createRouter()
  return r
}
