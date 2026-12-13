import { describe, expect, it } from 'vitest'
import type { PoolSummary } from '../src/coingecko/onchain.js'
import { rankXstocks, XSTOCK_COUNT } from '../src/routes/market.js'

const pool = (reserveUsd: number, volume24hUsd = 1000) => ({ reserveUsd, volume24hUsd }) as PoolSummary

describe('rankXstocks', () => {
  it('keeps the deepest live pools and drops thin, dead and unindexed ones', () => {
    const r = rankXstocks([
      { mint: 'thin', symbol: 'THINx', pool: pool(20_000) },
      { mint: 'mid', symbol: 'MIDx', pool: pool(400_000) },
      { mint: 'dead', symbol: 'DEADx', pool: pool(900_000, 0) },
      { mint: 'deep', symbol: 'DEEPx', pool: pool(2_000_000) },
      { mint: 'none', symbol: 'NONEx', pool: null },
    ])
    expect(r.map((x) => x.symbol)).toEqual(['DEEPx', 'MIDx'])
    expect(r[0].kind).toBe('xstock')
  })
  it('caps the list', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ mint: `m${i}`, symbol: `S${i}`, pool: pool(200_000 + i) }))
    expect(rankXstocks(many)).toHaveLength(XSTOCK_COUNT)
  })
})
