import type { AccountDeletionPreview } from '@quillsign/core'
import { deleteAccountRequestSchema } from '@quillsign/core/api/schemas'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { requireSessionAuth } from '../apikeys/middleware'
import { requestMeta } from '../audit/service'
import { clearSessionCookie } from '../auth/cookies'
import { authLimit } from '../auth/limits'
import { deleteAccount } from './delete'
import { buildAccountExport } from './export'
import { planAccountDeletion } from './plan'

// Privacy rights (task #113), mounted at /api/account. Browser session only: API keys get 403.
//   GET    /api/account/export     the account's data as a JSON attachment
//   GET    /api/account/deletion   what deleting the account would do; blockers
//   DELETE /api/account {email, password}   close the account (re-authenticated)

export function accountRoutes() {
  const r = createRouter()

  r.get('/export', async (c) => {
    const auth = requireSessionAuth(c)
    await authLimit(c, 'changePassword', `export:${auth.userId}`)
    const data = await buildAccountExport(c.get('deps'), auth.userId, auth.sessionId)
    const day = data.exportedAt.slice(0, 10)
    c.header('Cache-Control', 'private, no-store')
    c.header('Content-Disposition', `attachment; filename="quillsign-account-export-${day}.json"`)
    return c.body(JSON.stringify(data, null, 2), 200, { 'Content-Type': 'application/json; charset=utf-8' })
  })

  r.get('/deletion', async (c) => {
    const auth = requireSessionAuth(c)
    c.header('Cache-Control', 'private, no-store')
    return c.json<AccountDeletionPreview>((await planAccountDeletion(c.get('deps'), auth.userId)).preview)
  })

  r.delete('/', async (c) => {
    const auth = requireSessionAuth(c)
    const body = await parseJson(c, deleteAccountRequestSchema)
    await authLimit(c, 'changePassword', auth.userId)
    await deleteAccount(c.get('deps'), auth, requestMeta(c), body)
    clearSessionCookie(c)
    return c.body(null, 204)
  })

  return r
}
