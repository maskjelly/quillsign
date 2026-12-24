import { createRouter } from '../../platform/router'

// /api/auth (docs/ARCHITECTURE.md §10.2). Owner: auth agent (task #4).
// signup, login, logout, me (GET/PATCH), password-reset/request|confirm, verify-email(+/resend), password.
export function authRoutes() {
  const r = createRouter()
  return r
}
