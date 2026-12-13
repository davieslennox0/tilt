import { describe, expect, it } from 'vitest'
import { isCashLike, Listed, rankMatches } from '../src/market/catalog.js'
import { MarketToken, withPicks } from '../src/routes/market.js'
import { MAX_NODES } from '../src/routes/risk.js'

const l = (symbol: string, name: string, kind: Listed['kind'] = 'crypto'): Listed => ({ mint: `m-${name}`, symbol, name, kind })

describe('rankMatches', () => {
  const index = [l('JUPSOL', 'Jupiter Staked SOL'), l('CAT', 'Bonk Cat'), l('BONK', 'Bonk'), l('JUP', 'Jupiter'), l('NVDAx', 'NVIDIA xStock', 'xstock')]
  it('puts exact symbols first, then prefixes, then partial names', () => {
    expect(rankMatches(index, 'jup', 10).map((x) => x.symbol)).toEqual(['JUP', 'JUPSOL'])
    expect(rankMatches(index, 'bonk', 10).map((x) => x.symbol)).toEqual(['BONK', 'CAT'])
  })
  it('lets popular assets win ties', () => {
    const p = [l('PAAA', 'A'), l('PYTH', 'Pyth Network')]
    expect(rankMatches(p, 'p', 1, ['m-Pyth Network'])[0].symbol).toBe('PYTH')
  })
  it('finds an xStock by ticker without the x, and any token by mint', () => {
    expect(rankMatches(index, 'NVDA', 10)[0].symbol).toBe('NVDAx')
    expect(rankMatches(index, 'm-Bonk', 10)[0].symbol).toBe('BONK')
    expect(rankMatches(index, '  ', 10)).toEqual([])
  })
})

describe('isCashLike', () => {
  it('catches dollar and euro tokens only', () => {
    expect(['usdc', 'PYUSD', 'syrupUSDC', 'EURC'].every(isCashLike)).toBe(true)
    expect(['SOL', 'JUP', 'NEURAL', 'PUMP'].some(isCashLike)).toBe(false)
  })
})

describe('withPicks', () => {
  const base: MarketToken[] = [
    ...Array.from({ length: 14 }, (_, i) => ({ mint: `x${i}`, symbol: `X${i}`, kind: 'xstock' as const })),
    ...Array.from({ length: 10 }, (_, i) => ({ mint: `c${i}`, symbol: `C${i}`, kind: 'crypto' as const })),
  ]
  const pick = (m: string): MarketToken => ({ mint: m, symbol: m, kind: 'crypto' })
  it('adds picks, caps the map, and drops the shallowest xStocks first', () => {
    const r = withPicks(base, ['a', 'b', 'c'].map(pick))
    expect(r).toHaveLength(MAX_NODES)
    expect(r.slice(0, 3).map((x) => x.mint)).toEqual(['a', 'b', 'c'])
    expect(r.some((x) => x.mint === 'x13' || x.mint === 'x12')).toBe(false)
    expect(r.filter((x) => x.mint.startsWith('c') && x.mint !== 'c')).toHaveLength(10)
  })
  it('keeps a picked token that is already on the map', () => {
    const r = withPicks(base, [base[13], pick('a'), pick('b')])
    expect(r.some((x) => x.mint === 'x13')).toBe(true)
    expect(new Set(r.map((x) => x.mint)).size).toBe(r.length)
  })
})
