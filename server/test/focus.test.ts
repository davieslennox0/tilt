import { describe, expect, it } from 'vitest'
import { CgPool, pickDeepest } from '../src/coingecko/onchain.js'
import { historyRow } from '../src/market/candle.js'
import { align, makeGrid, present, stdev, winsorize } from '../src/risk/stats.js'
import { focusProposal, userPrompt } from '../src/copilot/cards.js'
import type { RiskResult } from '../src/routes/risk.js'

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const pool = (address: string, reserve: number, volume: number, base: string, quote: string) =>
  ({
    id: address,
    type: 'pool',
    attributes: { address, name: address, reserve_in_usd: String(reserve), volume_usd: { h24: String(volume) } },
    relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } },
  }) as unknown as CgPool

describe('price pool', () => {
  it('charts cbBTC from its dollar pool although the SOL pool is deeper', () => {
    const p = pickDeepest(
      [pool('sol', 3_514_735, 907_432, 'cbbtc', 'sol'), pool('usdc', 2_863_085, 4_923_090, 'cbbtc', USDC)],
      'cbbtc',
    )
    expect([p?.address, p?.chartAddress]).toEqual(['sol', 'usdc'])
  })
  it('keeps the deepest pool when the dollar pool is tiny or idle', () => {
    const deep = pool('sol', 1_000_000, 500_000, 'm', 'sol')
    expect(pickDeepest([deep, pool('thin', 50_000, 400_000, 'm', USDC)], 'm')?.chartAddress).toBe('sol')
    expect(pickDeepest([deep, pool('idle', 900_000, 10, 'm', USDC)], 'm')?.chartAddress).toBe('sol')
  })
})

describe('winsorize', () => {
  // quiet bars of about 10 bps with two 1% spikes and back
  const quiet = Array.from({ length: 59 }, (_, i) => (i % 2 ? 1 : -1) * (0.0006 + (i % 5) * 0.0002))
  const spiky = quiet.map((r, i) => (i === 10 || i === 30 ? 0.0096 : i === 11 || i === 31 ? -0.0096 : r))

  it('removes spikes that a plain 5σ limit would let through', () => {
    const plain = stdev(spiky)!
    expect(Math.max(...spiky.map(Math.abs)) / plain).toBeLessThan(5)
    expect(stdev(present(winsorize(spiky)))!).toBeLessThan(plain * 0.75)
  })
  it('leaves ordinary returns, gaps and quiet tokens alone', () => {
    expect(winsorize(quiet)).toEqual(quiet)
    expect(winsorize([null, 0, 0, 0.02, 0, -0.01, 0])).toEqual([null, 0, 0, 0.02, 0, -0.01, 0])
    expect(winsorize([null, ...spiky])[0]).toBeNull()
  })
  it('is applied when bars are aligned', () => {
    let p = 100
    const bars = spiky.map((r, i) => ((p *= Math.exp(r)), { t: i * 60, o: p, h: p, l: p, c: p, v: 1 }))
    const a = align(bars, makeGrid(58 * 60, 60, 59), 60)
    expect(Math.max(...present(a.returns).map(Math.abs))).toBeLessThan(0.0096)
  })
})

describe('historyRow', () => {
  const bar = (t: number, c: number) => ({ t, o: c - 1, h: c + 1, l: c - 2, c, v: 1 })
  it('returns 30 one-minute bars for 5m and fills gaps flat', () => {
    const row = historyRow([bar(60_000 - 60 * 40, 5), bar(60_000 - 60 * 3, 10), bar(60_000, 12)], '5m', 60_030)
    expect(row).toHaveLength(30)
    expect(row[0]).toEqual({ t: 60_000 - 60 * 29, o: 5, h: 5, l: 5, c: 5 })
    expect(row.at(-2)).toMatchObject({ o: 10, h: 10, l: 10, c: 10 })
    expect(row.at(-1)).toEqual({ t: 60_000, o: 11, h: 13, l: 10, c: 12 })
  })
  it('starts at the first known price', () => {
    expect(historyRow([bar(60_000, 12)], '1h', 60_000)).toHaveLength(1)
    expect(historyRow([], '1h', 60_000)).toEqual([])
  })
})

describe('scoped hedge', () => {
  it('sells only the focused asset', () => {
    const r = {
      assets: [
        { symbol: 'SOL', weight: 0.6, volAnn: 0.4, liquidity: { score: 95 } },
        { symbol: 'THIN', weight: 0.1, volAnn: 2, liquidity: { score: 20 } },
      ],
    } as unknown as RiskResult
    expect(focusProposal(r, 0).sells).toEqual([{ asset: 'A1', pct: 30 }])
    expect(focusProposal(r, 1).sells).toEqual([{ asset: 'A2', pct: 50 }])
  })
  it('tells the model which asset', () => {
    const s = {} as Parameters<typeof userPrompt>[0]
    expect(JSON.parse(userPrompt(s, new Map(), 2)).request).toContain('A3')
    expect(JSON.parse(userPrompt(s, new Map())).request).toBeUndefined()
  })
})
