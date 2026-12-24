import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../testing/index'
import { seedUser } from '../../testing/seed'
import { markEmailVerifiedByProof } from './email-proof'
import { users } from './schema'

let t: TestApp
afterEach(() => t?.close())

const verifiedAt = async (userId: string) => (await t.deps.db.select({ at: users.emailVerifiedAt }).from(users).where(eq(users.id, userId)))[0]!.at

describe('markEmailVerifiedByProof (task #192)', () => {
  it('verifies only the account whose address was proven, normalised like signup, and only once', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps, { email: 'pat@example.com' })
    const now = t.clock()

    expect(await markEmailVerifiedByProof(t.deps.db, { userId: u.userId, provenEmail: 'someone@example.com', now })).toBe(false)
    expect(await verifiedAt(u.userId)).toBeNull()

    expect(await markEmailVerifiedByProof(t.deps.db, { userId: u.userId, provenEmail: '  PAT@Example.COM ', now })).toBe(true)
    expect(await verifiedAt(u.userId)).toEqual(now)

    const later = new Date(now.getTime() + 60_000)
    expect(await markEmailVerifiedByProof(t.deps.db, { userId: u.userId, provenEmail: 'pat@example.com', now: later })).toBe(false)
    expect(await verifiedAt(u.userId)).toEqual(now)
  })

  it("proving another account's address verifies neither account", async () => {
    t = await createTestApp()
    const pat = await seedUser(t.deps, { email: 'pat@example.com' })
    const sam = await seedUser(t.deps, { email: 'sam@example.com' })
    expect(await markEmailVerifiedByProof(t.deps.db, { userId: sam.userId, provenEmail: 'pat@example.com', now: t.clock() })).toBe(false)
    expect(await verifiedAt(sam.userId)).toBeNull()
    expect(await verifiedAt(pat.userId)).toBeNull()
  })
})
