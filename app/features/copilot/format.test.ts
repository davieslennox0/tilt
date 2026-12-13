import { describe, expect, it } from 'vitest'
import { amount, buildError } from './format'

describe('amount', () => {
  it('places the decimal point', () => {
    expect(amount('1234567', 6)).toBe('1.2346')
    expect(amount('5', 9)).toBe('5e-9')
    expect(amount('250000', 6)).toBe('0.25')
    expect(amount('42', 0)).toBe('42')
    expect(amount('0', 6)).toBe('0')
  })
  it('never presents raw units as a token amount', () => {
    expect(amount('1234567', null)).toContain('units')
  })
})

it('explains impact codes', () => {
  expect(buildError('impact_312bps_use_twap')).toMatch(/TWAP/)
})
