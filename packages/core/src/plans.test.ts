import { describe, expect, it } from 'vitest'
import { ANNUAL_FREE_MONTHS, CLOUD_PLAN_ORDER, PLANS, SELF_HOST_LICENSE } from './plans'

describe('plan pricing fields', () => {
  it('carries the numeric list prices from product:plans', () => {
    expect(PLANS.free.priceMonthlyUsd).toBe(0)
    expect(PLANS.pro.priceMonthlyUsd).toBe(12)
    expect(PLANS.team.priceMonthlyUsd).toBe(25)
    expect(PLANS.team.minSeats).toBe(2)
    expect(PLANS.enterprise.priceMonthlyUsd).toBeNull()
    expect(PLANS.enterprise.fromMonthlyUsd).toBe(1000)
    expect(SELF_HOST_LICENSE).toEqual({ fromPerUserMonthlyUsd: 20, minSeats: 25, billing: 'annual' })
    expect(ANNUAL_FREE_MONTHS).toBe(2)
  })

  it('keeps priceLabel in step with priceMonthlyUsd', () => {
    for (const id of CLOUD_PLAN_ORDER) {
      const { priceLabel, priceMonthlyUsd } = PLANS[id]
      if (priceMonthlyUsd === null) expect(priceLabel).not.toMatch(/^\$/)
      else expect(priceLabel.startsWith(`$${priceMonthlyUsd}`)).toBe(true)
    }
  })

  it('cloud plans are ordered cheapest first', () => {
    const priced = CLOUD_PLAN_ORDER.map((id) => PLANS[id].priceMonthlyUsd).filter((p): p is number => p !== null)
    expect(priced).toEqual([...priced].sort((a, b) => a - b))
  })
})
