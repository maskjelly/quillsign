import { describe, expect, it } from 'vitest'
import { DELETED_POLICY, STRIPE_STATUS_POLICY, STRIPE_STATUSES, stripeStatusPolicy } from './status'

describe('Stripe status policy table', () => {
  it('covers every Stripe subscription status exactly', () => {
    expect(Object.keys(STRIPE_STATUS_POLICY).sort()).toEqual([...STRIPE_STATUSES].sort())
  })

  it.each([
    ['active', 'active', 'paid', false],
    ['trialing', 'trialing', 'paid', false],
    ['past_due', 'past_due', 'grace', false],
    ['incomplete', 'canceled', 'none', false],
    ['unpaid', 'canceled', 'none', false],
    ['paused', 'canceled', 'none', false],
    ['canceled', 'canceled', 'none', true],
    ['incomplete_expired', 'canceled', 'none', true],
  ] as const)('%s → stored %s, access %s, terminal %s', (status, stored, access, terminal) => {
    expect(stripeStatusPolicy(status)).toMatchObject({ stored, access, terminal })
  })

  it('only active and trialing grant paid access', () => {
    const paid = STRIPE_STATUSES.filter((s) => STRIPE_STATUS_POLICY[s].access === 'paid')
    expect(paid.sort()).toEqual(['active', 'trialing'])
  })

  it('fails closed for unknown or prototype-named statuses', () => {
    for (const s of ['', 'ACTIVE', 'something_new', 'constructor', '__proto__', 'toString']) {
      expect(stripeStatusPolicy(s)).toMatchObject({ stored: 'canceled', access: 'none' })
    }
  })

  it('deletion is terminal and never grants', () => {
    expect(DELETED_POLICY).toMatchObject({ stored: 'canceled', access: 'none', terminal: true })
  })

  it('ranks the lifecycle so a same-second tie never moves back to incomplete', () => {
    expect(stripeStatusPolicy('active').rank).toBeGreaterThan(stripeStatusPolicy('incomplete').rank)
    expect(stripeStatusPolicy('canceled').rank).toBeGreaterThan(stripeStatusPolicy('active').rank)
  })
})
