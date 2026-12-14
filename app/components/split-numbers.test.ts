import { describe, expect, it } from 'vitest'
import { splitNumbers } from './split-numbers'

const numbers = (t: string) =>
  splitNumbers(t)
    .filter((x) => x.number)
    .map((x) => x.text)

describe('splitNumbers', () => {
  it('finds prices, percentages, signs and units', () => {
    expect(numbers('$0.00000187')).toEqual(['$0.00000187'])
    expect(numbers('Sell SOL 30% → USDC 100%')).toEqual(['30%', '100%'])
    expect(numbers('−$1,234.50 and +0.73%.')).toEqual(['−$1,234.50', '+0.73%'])
    expect(numbers('β SOL -0.29 · 24h · Impact 3 bps')).toEqual(['-0.29', '24h', '3'])
  })
  it('leaves symbols and addresses alone, and loses nothing', () => {
    expect(numbers('T22 4k3Dyj…X6R 1INCH')).toEqual([])
    const t = 'Vol 35%, $5 of 1INCH at 1.87e-7'
    expect(
      splitNumbers(t)
        .map((x) => x.text)
        .join(''),
    ).toBe(t)
  })
})
