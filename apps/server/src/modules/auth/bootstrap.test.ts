import type { AuthSession } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { signupAndLogin } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { loadConfig } from '../../platform/config'
import type { Logger } from '../../platform/logger'
import { prepareAdminBootstrap } from './bootstrap'
import { users } from './schema'

// Security task #94: on self-host the first instance administrator needs an operator setup token.

const ENV_TOKEN = 'operator-setup-token-0123456789abcdef'

let t: TestApp
afterEach(() => t?.close())

const post = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code
const signupBody = (email: string, extra: Record<string, unknown> = {}) => ({ name: 'Op Erator', email, password: 'correct horse battery', ...extra })

function capturingLogger() {
  const lines: { level: string; msg: string; fields?: Record<string, unknown> }[] = []
  const at = (level: string) => (msg: string, fields?: Record<string, unknown>) => void lines.push({ level, msg, fields })
  const log = { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } as unknown as Logger
  return { log, lines }
}

describe('first instance administrator (self-host)', () => {
  it('the first public signup is not admin without a token', async () => {
    t = await createTestApp({ adminBootstrapToken: ENV_TOKEN })
    const first = await signupAndLogin(t)
    expect(first.user.isInstanceAdmin).toBe(false)
  })

  it('signup with ADMIN_BOOTSTRAP_TOKEN creates the admin; the token cannot mint a second one', async () => {
    t = await createTestApp({ adminBootstrapToken: ENV_TOKEN })
    await signupAndLogin(t) // an attacker raced the operator: still a plain account
    const res = await t.request('/api/auth/signup', post(signupBody('op@example.com', { adminBootstrapToken: ENV_TOKEN })))
    expect(res.status).toBe(201)
    expect(((await res.json()) as AuthSession).user.isInstanceAdmin).toBe(true)

    const again = await t.request('/api/auth/signup', post(signupBody('op2@example.com', { adminBootstrapToken: ENV_TOKEN })))
    expect(again.status).toBe(403)
    expect(await errorCode(again)).toBe('forbidden')
    expect(await t.deps.db.select().from(users).where(eq(users.email, 'op2@example.com'))).toHaveLength(0)
  })

  it('GET /api/health reports adminSetupRequired until an administrator exists', async () => {
    t = await createTestApp({ adminBootstrapToken: ENV_TOKEN })
    const health = async () => ((await (await t.request('/api/health')).json()) as { adminSetupRequired?: boolean }).adminSetupRequired
    expect(await health()).toBe(true)
    await signupAndLogin(t)
    expect(await health()).toBe(true)
    expect((await t.request('/api/auth/signup', post(signupBody('op@example.com', { adminBootstrapToken: ENV_TOKEN })))).status).toBe(201)
    expect(await health()).toBe(false)
  })

  it('a wrong token fails the signup and creates no account', async () => {
    t = await createTestApp({ adminBootstrapToken: ENV_TOKEN })
    const res = await t.request('/api/auth/signup', post(signupBody('guess@example.com', { adminBootstrapToken: 'x'.repeat(36) })))
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('forbidden')
    expect(await t.deps.db.select().from(users).where(eq(users.email, 'guess@example.com'))).toHaveLength(0)
  })

  it('with no env token nothing can bootstrap until the boot-generated token is used', async () => {
    t = await createTestApp()
    const blocked = await t.request('/api/auth/signup', post(signupBody('a@example.com', { adminBootstrapToken: 'anything-at-all-here' })))
    expect(blocked.status).toBe(403)

    const { log, lines } = capturingLogger()
    const token = await prepareAdminBootstrap({ ...t.deps, log })
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(lines.find((l) => l.level === 'warn')?.fields?.setupToken).toBe(token)

    const ok = await t.request('/api/auth/signup', post(signupBody('op@example.com', { adminBootstrapToken: token })))
    expect(ok.status).toBe(201)
    expect(((await ok.json()) as AuthSession).user.isInstanceAdmin).toBe(true)

    // One-time: spent, and nothing is logged on the next boot because an admin exists.
    const reuse = await t.request('/api/auth/signup', post(signupBody('op2@example.com', { adminBootstrapToken: token })))
    expect(reuse.status).toBe(403)
    expect(await prepareAdminBootstrap({ ...t.deps, log })).toBeNull()
  })

  it('a signed-in user can claim admin with the token via POST /api/auth/admin-bootstrap, once', async () => {
    t = await createTestApp({ adminBootstrapToken: ENV_TOKEN })
    const dana = await signupAndLogin(t)
    const alex = await signupAndLogin(t)

    const wrong = await dana.request('/api/auth/admin-bootstrap', { method: 'POST', json: { token: 'not-the-token-0123456789' } })
    expect(wrong.status).toBe(403)

    const res = await dana.request('/api/auth/admin-bootstrap', { method: 'POST', json: { token: ENV_TOKEN } })
    expect(res.status).toBe(200)
    expect(((await res.json()) as AuthSession).user.isInstanceAdmin).toBe(true)

    const second = await alex.request('/api/auth/admin-bootstrap', { method: 'POST', json: { token: ENV_TOKEN } })
    expect(second.status).toBe(403)
    const [row] = await t.deps.db.select().from(users).where(eq(users.id, alex.user.id))
    expect(row!.isInstanceAdmin).toBe(false)

    // Anonymous callers are rejected.
    expect((await t.request('/api/auth/admin-bootstrap', post({ token: ENV_TOKEN }))).status).toBe(401)
  })

  it('cloud mode never grants instance admin, even with a token', async () => {
    t = await createTestApp({ mode: 'cloud', adminBootstrapToken: ENV_TOKEN })
    const res = await t.request('/api/auth/signup', post(signupBody('op@example.com', { adminBootstrapToken: ENV_TOKEN })))
    expect(res.status).toBe(403)
    expect(await prepareAdminBootstrap(t.deps)).toBeNull()
  })

  it('ADMIN_BOOTSTRAP_TOKEN must be long enough', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', ADMIN_BOOTSTRAP_TOKEN: 'short' })).toThrow(/ADMIN_BOOTSTRAP_TOKEN/)
    expect(loadConfig({ NODE_ENV: 'test', ADMIN_BOOTSTRAP_TOKEN: ENV_TOKEN }).adminBootstrapToken).toBe(ENV_TOKEN)
  })
})
