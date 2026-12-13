import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import {
  align,
  Bar,
  beta,
  correlationMatrix,
  flatBars,
  hhi,
  makeGrid,
  pearson,
  portfolioReturns,
  present,
  priceChange,
  stdev,
  volumeMomentum,
} from '../src/risk/stats.js'
import { cpmmImpact, cpmmSafeMaxUsd, liquidityHealth, logScore, searchSafeMax } from '../src/risk/liquidity.js'
import { computeDrift, usMarketOpen } from '../src/risk/xstock.js'
import { ReserveHistory } from '../src/store/reserves.js'
import { cpmmExitUsd } from '../src/portfolio/valuation.js'

// --- helpers -----------------------------------------------------------------

/** deterministic PRNG (mulberry32) */
function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r())

/** bars on a 60 s grid from a list of log returns */
function barsFrom(returns: number[], start = 1_800_000_000, step = 60, p0 = 100): Bar[] {
  let p = p0
  const out: Bar[] = [{ t: start, o: p, h: p, l: p, c: p, v: 1 }]
  returns.forEach((r, i) => {
    p *= Math.exp(r)
    out.push({ t: start + (i + 1) * step, o: p, h: p, l: p, c: p, v: 1 })
  })
  return out
}

function loadFixture(name: string): Bar[] {
  const j = JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
  return (j.ohlcv_list as number[][]).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })).sort((a, b) => a.t - b.t)
}

// --- alignment ---------------------------------------------------------------

describe('align', () => {
  it('carries the last close through missing bars and leaves leading gaps empty', () => {
    const grid = [0, 60, 120, 180, 240]
    const a = align(
      [
        { t: 60, o: 1, h: 1, l: 1, c: 10, v: 5 },
        { t: 180, o: 1, h: 1, l: 1, c: 20, v: 7 },
      ],
      grid,
      60,
    )
    expect(a.closes).toEqual([null, 10, 10, 20, 20])
    expect(a.observed).toBe(2)
    expect(a.volume).toEqual([0, 5, 0, 7, 0])
    expect(a.returns[0]).toBeNull()
    expect(a.returns[1]).toBeNull() // no price before t=60
    expect(a.returns[2]).toBe(0) // carried forward
    expect(a.returns[3]).toBeCloseTo(Math.log(2), 12)
  })
  it('seeds carry-forward from a bar before the window', () => {
    const a = align([{ t: 0, o: 1, h: 1, l: 1, c: 5, v: 1 }], [60, 120], 60)
    expect(a.closes).toEqual([5, 5])
    expect(a.observed).toBe(0)
  })
  it('makeGrid ends on the last whole step', () => {
    expect(makeGrid(1000, 60, 3)).toEqual([840, 900, 960])
  })
})

// --- correlation, beta, vol on synthetic series with known answers ------------

describe('correlation engine (synthetic)', () => {
  const r = rng(42)
  const n = 200
  const base = Array.from({ length: n }, () => 0.01 * gauss(r))
  const noise = Array.from({ length: n }, () => 0.01 * gauss(r))
  const grid = makeGrid(1_800_000_000 + n * 60, 60, n + 1)
  const series = new Map([
    ['SOL', align(barsFrom(base), grid, 60)],
    ['LEV2', align(barsFrom(base.map((x) => 2 * x)), grid, 60)],
    ['INV', align(barsFrom(base.map((x) => -x)), grid, 60)],
    ['IND', align(barsFrom(noise), grid, 60)],
    ['FLAT', align(barsFrom(base.map(() => 0)), grid, 60)],
  ])

  it('Pearson on log returns: identical → 1, scaled → 1, inverted → −1, independent ≈ 0', () => {
    const m = correlationMatrix(['SOL', 'LEV2', 'INV', 'IND', 'FLAT'], series)
    expect(m.rho[0][0]).toBe(1)
    expect(m.rho[0][1]).toBeCloseTo(1, 10)
    expect(m.rho[0][2]).toBeCloseTo(-1, 10)
    expect(Math.abs(m.rho[0][3]!)).toBeLessThan(0.2)
    expect(m.rho[0][4]).toBeNull() // zero variance (a stablecoin) → undefined, not 0
    expect(m.n[0][1]).toBe(n)
    // covariance of 2x is 2·var
    expect(m.cov[0][1]! / m.cov[0][0]!).toBeCloseTo(2, 10)
  })

  it('beta: SOL vs SOL = 1, 2x leverage = 2, independent ≈ 0', () => {
    const sol = series.get('SOL')!.returns
    expect(beta(sol, sol).beta).toBeCloseTo(1, 10)
    expect(beta(series.get('LEV2')!.returns, sol).beta).toBeCloseTo(2, 10)
    expect(Math.abs(beta(series.get('IND')!.returns, sol).beta!)).toBeLessThan(0.3)
  })

  it('portfolio returns weight-average the assets; 50/50 SOL+INV is flat', () => {
    const rp = portfolioReturns(
      new Map([
        ['SOL', 1],
        ['INV', 1],
      ]),
      series,
      grid.length,
    )
    for (const x of present(rp)) expect(Math.abs(x)).toBeLessThan(1e-12)
  })

  it('stdev recovers the generating vol', () => {
    expect(stdev(present(series.get('SOL')!.returns))!).toBeGreaterThan(0.008)
    expect(stdev(present(series.get('SOL')!.returns))!).toBeLessThan(0.012)
  })
})

// --- real fixture OHLCV ------------------------------------------------------

describe('correlation engine (fixture OHLCV, 24h view = 96×15m)', () => {
  const step = 900
  const sol = loadFixture('ohlcv-24h-sol.json')
  const btc = loadFixture('ohlcv-24h-cbbtc.json')
  const usdc = loadFixture('ohlcv-24h-usdc.json')
  const end = Math.max(...[...sol, ...btc, ...usdc].map((b) => b.t)) + step
  const grid = makeGrid(end, step, 96)
  const series = new Map([
    ['SOL', align(sol, grid, step)],
    ['BTC', align(btc, grid, step)],
    ['USDC', align(usdc, grid, step)],
  ])
  const m = correlationMatrix(['SOL', 'BTC', 'USDC'], series)

  it('has enough aligned samples to be confident', () => {
    expect(m.n[0][1]).toBeGreaterThanOrEqual(30)
  })
  it('ρ is a valid correlation and the matrix is symmetric', () => {
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        const v = m.rho[i][j]
        if (v != null) expect(Math.abs(v)).toBeLessThanOrEqual(1)
        expect(m.rho[i][j]).toEqual(m.rho[j][i])
      }
  })
  it('USDC priced through a SOL pool picks up SOL noise, so stables are pinned flat', () => {
    const vSol = stdev(present(series.get('SOL')!.returns))!
    const vUsdcRaw = stdev(present(series.get('USDC')!.returns))!
    expect(vSol).toBeGreaterThan(0)
    expect(vUsdcRaw).toBeGreaterThan(0) // the data quirk this guards against
    const pinned = align(flatBars(grid), grid, step)
    expect(stdev(present(pinned.returns))).toBe(0)
    const m2 = correlationMatrix(
      ['SOL', 'USDC'],
      new Map([
        ['SOL', series.get('SOL')!],
        ['USDC', pinned],
      ]),
    )
    expect(m2.rho[0][1]).toBeNull()
  })
})

// --- small helpers -----------------------------------------------------------

describe('concentration, momentum, pulse', () => {
  it('HHI: 4 equal positions → 0.25, effective N 4; one position → 1', () => {
    expect(hhi([1, 1, 1, 1])).toEqual({ hhi: 0.25, effectiveN: 4 })
    expect(hhi([5, 0, 0]).hhi).toBe(1)
  })
  it('volume momentum: recent quarter vs earlier', () => {
    expect(volumeMomentum([1, 1, 1, 1, 1, 1, 3, 3])).toBe(3)
    expect(volumeMomentum([1, 1])).toBeNull()
  })
  it('priceChange over 5 steps', () => {
    expect(priceChange([100, 101, 102, 103, 104, 110], 5)).toBeCloseTo(0.1, 12)
  })
})

describe('liquidity health and safe max order', () => {
  it('logScore maps good→100, bad→0, log-interpolated', () => {
    expect(logScore(0.001, 0.005, 0.2)).toBe(100)
    expect(logScore(0.3, 0.005, 0.2)).toBe(0)
    expect(logScore(Math.sqrt(0.005 * 0.2), 0.005, 0.2)).toBeCloseTo(50, 6)
  })
  it('deep pool + small position scores high; thin pool + cliff scores low', () => {
    const good = liquidityHealth({
      quotedUsd: 100,
      reserveUsd: 10_000_000,
      volume24hUsd: 20_000_000,
      impact: 0.0005,
      reserveChange1h: 0,
    })
    const bad = liquidityHealth({
      quotedUsd: 5_000,
      reserveUsd: 20_000,
      volume24hUsd: 50,
      impact: 0.15,
      reserveChange1h: -0.35,
    })
    expect(good.score).toBeGreaterThan(90)
    expect(bad.score).toBeLessThan(15)
  })
  it('missing components are renormalised away', () => {
    const h = liquidityHealth({
      quotedUsd: 100,
      reserveUsd: 10_000_000,
      volume24hUsd: 20_000_000,
      impact: null,
      reserveChange1h: null,
    })
    expect(h.components.impact).toBeNull()
    expect(h.score).toBeGreaterThan(90)
  })
  it('CPMM safe max sits exactly at the 1% impact cap', () => {
    const R = 1_000_000
    expect(cpmmImpact(cpmmSafeMaxUsd(R, 0.01), R)).toBeCloseTo(0.01, 10)
  })
  it('binary search with live quotes converges under the cap within the quote budget', async () => {
    const reserve = 200_000 // Q = 100k
    const price = 2
    const decimals = 6
    // fake Jupiter: CPMM with a 0.3% fee
    const quote = async (raw: bigint) => {
      const usd = (Number(raw) / 1e6) * price
      const out = cpmmExitUsd(usd, reserve) * 0.997
      return { inAmount: String(raw), outUsd: out, impact: 1 - out / usd, route: ['fake'], quotedAt: 0 }
    }
    const positionRaw = BigInt(50_000 * 1e6) // $100k position
    const r = await searchSafeMax({ quote, positionRaw, decimals, priceUsd: price, reserveUsd: reserve, maxQuotes: 8 })
    expect(r!.quotes).toBeLessThanOrEqual(8)
    const check = await quote(BigInt(Math.floor(r!.units * 1e6)))
    expect(check.impact).toBeLessThanOrEqual(0.01)
    expect(r!.usd).toBeGreaterThan(300) // the fee eats most of the 1% budget, but some size fits
  })
  it('whole position within cap → safe max is the whole position after one quote', async () => {
    const quote = async (raw: bigint) => ({ inAmount: String(raw), outUsd: 10, impact: 0.001, route: [], quotedAt: 0 })
    const r = await searchSafeMax({ quote, positionRaw: 10_000_000n, decimals: 6, priceUsd: 1, reserveUsd: 1e9 })
    expect(r).toMatchObject({ units: 10, quotes: 1 })
  })
})

describe('xStock drift and market hours', () => {
  it('US session in New York time, DST-aware', () => {
    expect(usMarketOpen(new Date('2026-12-14T15:00:00Z'))).toBe(true) // Mon 10:00 EST
    expect(usMarketOpen(new Date('2026-12-14T14:00:00Z'))).toBe(false) // Mon 09:00 EST
    expect(usMarketOpen(new Date('2026-12-14T21:30:00Z'))).toBe(false) // Mon 16:30 EST
    expect(usMarketOpen(new Date('2026-07-13T13:45:00Z'))).toBe(true) // Mon 09:45 EDT
    expect(usMarketOpen(new Date('2026-12-12T16:00:00Z'))).toBe(false) // Saturday
  })
  it('flags drift beyond 0.5% either way', () => {
    const d = (dex: number) =>
      computeDrift({ mint: 'm', symbol: 'NVDAx', coinId: 'nvidia-xstock', dexPriceUsd: dex }, { usd: 100 }, false)
    expect(d(100.4).flagged).toBe(false)
    expect(d(100.6).flagged).toBe(true)
    expect(d(99.3).flagged).toBe(true)
    expect(d(100.6).drift).toBeCloseTo(0.006, 10)
    expect(computeDrift({ mint: 'm', symbol: 'X', coinId: 'x', dexPriceUsd: 1 }, undefined, true)).toMatchObject({
      drift: null,
      flagged: false,
      marketClosed: true,
    })
  })
})

describe('quote cache', () => {
  it('a Jupiter quote survives the JSON cache round-trip', async () => {
    const { TieredCache } = await import('../src/lib/cache.js')
    const c = new TieredCache(':memory:')
    const q = { inAmount: '123', outUsd: 1, impact: 0.01, route: ['x'], quotedAt: 1 }
    expect(await c.wrap('q', 1000, async () => q)).toEqual(q)
    expect(c.get('q')).toEqual(q)
  })
})

describe('reserve history (liquidity cliff)', () => {
  it('measures change vs the snapshot ~window ago, and refuses stale history', () => {
    const rh = new ReserveHistory(new Database(':memory:'))
    const t0 = Date.UTC(2026, 11, 13, 12, 0)
    rh.record('pool', 1_000_000, t0)
    rh.record('pool', 900_000, t0 + 30 * 60_000)
    expect(rh.change('pool', 650_000, 3600, t0 + 60 * 60_000)).toBeCloseTo(-0.35, 10)
    expect(rh.change('pool', 650_000, 3600, t0 + 3 * 3600_000)).toBeNull() // nearest snapshot too old
    expect(rh.change('other', 1, 3600, t0)).toBeNull()
  })
})
