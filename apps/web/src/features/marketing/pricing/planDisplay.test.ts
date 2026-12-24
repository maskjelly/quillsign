import { describe, expect, it } from 'vitest'
import { PLANS } from '@quillsign/core/plans'
import { ANNUAL_SAVING_PERCENT, priceView } from './planDisplay'

describe('pricing priceView', () => {
  it('shows list prices monthly and the per-month equivalent annually', () => {
    expect(priceView('pro', 'monthly')).toEqual({ amount: `$${PLANS.pro.priceMonthlyUsd}`, unit: '/month', note: 'Billed monthly' })
    expect(priceView('pro', 'annual')).toEqual({ amount: '$10', unit: '/month', note: '$120 billed yearly, save $24' })
    expect(priceView('team', 'annual').note).toBe('$250 per user billed yearly, save $50')
  })

  it('keeps free and custom plans stable across billing periods', () => {
    expect(priceView('free', 'annual')).toEqual(priceView('free', 'monthly'))
    expect(priceView('enterprise', 'annual').amount).toBe('Custom')
  })

  it('derives the annual saving from the catalog', () => {
    expect(ANNUAL_SAVING_PERCENT).toBe(17)
  })
})
