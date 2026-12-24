import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashPassword } from '../../platform/crypto'
import { createTestApp, type TestApp } from '../../testing/index'
import { seedUser } from '../../testing/seed'
import { recoverUnverifiedAccountByProof } from './email-proof'
import { sessions, users } from './schema'
import { changePassword, login } from './service'

// Task #224: run SSO recovery after the old password was verified but before the login/change commits.
const race = vi.hoisted(() => ({ afterVerify: null as null | (() => Promise<void>) }))
vi.mock('../../platform/crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../platform/crypto')>()
  return {
    ...real,
    verifyPassword: async (password: string, stored: string) => {
      const ok = await real.verifyPassword(password, stored)
      const hook = race.afterVerify
      race.afterVerify = null
      if (hook) await hook()
      return ok
    },
  }
})

let t: TestApp
afterEach(() => {
  race.afterVerify = null
  return t?.close()
})

const PASSWORD = 'correct horse battery staple'

async function setup() {
  t = await createTestApp()
  const u = await seedUser(t.deps, { email: 'pat@example.com' })
  const oldHash = await hashPassword(PASSWORD)
  await t.deps.db.update(users).set({ passwordHash: oldHash }).where(eq(users.id, u.userId))
  race.afterVerify = async () => {
    const recovered = await t.deps.db.transaction((tx) =>
      recoverUnverifiedAccountByProof(tx, { userId: u.userId, provenEmail: 'pat@example.com', now: t.clock() }),
    )
    expect(recovered).toBe(true)
  }
  return { userId: u.userId, oldHash }
}

const passwordHashOf = async (userId: string) => (await t.deps.db.select().from(users).where(eq(users.id, userId)))[0]!.passwordHash
const sessionCount = async (userId: string) => (await t.deps.db.select().from(sessions).where(eq(sessions.userId, userId))).length

describe('password credential vs SSO recovery (task #224)', () => {
  it('a login that verified the old password before recovery creates no session', async () => {
    const { userId } = await setup()
    await expect(login(t.deps, { email: 'pat@example.com', password: PASSWORD }, { ip: null, userAgent: null })).rejects.toMatchObject({ code: 'unauthenticated' })
    expect(await sessionCount(userId)).toBe(0)
  })

  it('a password change that verified the old password before recovery does not set a new password', async () => {
    const { userId, oldHash } = await setup()
    await expect(
      changePassword(t.deps, { userId, currentPassword: PASSWORD, newPassword: 'a brand new passphrase', keepSessionId: null }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    const after = await passwordHashOf(userId)
    expect(after).not.toBe(oldHash)
    // The recovery's unusable random password stays; the requested one was not stored.
    const { verifyPassword } = await vi.importActual<typeof import('../../platform/crypto')>('../../platform/crypto')
    expect(await verifyPassword('a brand new passphrase', after)).toBe(false)
  })

  it('without a concurrent recovery, login and change still succeed', async () => {
    const { userId } = await setup()
    race.afterVerify = null
    const before = await sessionCount(userId)
    await login(t.deps, { email: 'pat@example.com', password: PASSWORD }, { ip: null, userAgent: null })
    expect(await sessionCount(userId)).toBe(before + 1)
    await changePassword(t.deps, { userId, currentPassword: PASSWORD, newPassword: 'a brand new passphrase', keepSessionId: null })
    expect(await sessionCount(userId)).toBe(0)
  })
})
