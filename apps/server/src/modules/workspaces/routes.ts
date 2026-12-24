import { createRouter } from '../../platform/router'

// /api/workspaces (docs/ARCHITECTURE.md §10.3). Owner: auth agent (task #4).
// GET /, POST /:id/activate, POST / (teams feature, ee-gated).
export function workspacesRoutes() {
  const r = createRouter()
  return r
}
