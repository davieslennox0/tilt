import { describe, expect, it } from 'vitest'
import {
  covAccessor,
  elevation,
  healthColor,
  layout,
  portfolioVolAnn,
  sliderWeights,
  SECONDS_PER_YEAR,
  tethers,
  zoneOf,
} from './math'

describe('layout', () => {
  it('puts correlated assets closer than anti-correlated ones, deterministically', () => {
    const R = [
      [1, 0.95, -0.8],
      [0.95, 1, -0.7],
      [-0.8, -0.7, 1],
    ]
    const p = layout(['a', 'b', 'c'], (i, j) => R[i][j])
    const d = (i: number, j: number) => Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1])
    expect(d(0, 1)).toBeLessThan(d(0, 2) / 2)
    expect(layout(['a', 'b', 'c'], (i, j) => R[i][j])).toEqual(p)
  })
  it('handles 0 and 1 node', () => {
    expect(layout([], () => null)).toEqual([])
    expect(layout(['x'], () => null)).toEqual([[0, 0]])
  })
})

describe('encodings', () => {
  it('elevation is monotonic in vol and bounded', () => {
    expect(elevation(0)).toBe(0)
    expect(elevation(0.4)).toBeLessThan(elevation(1))
    expect(elevation(10)).toBe(1)
  })
  it('health colour goes red → amber → green', () => {
    const [r0, g0] = healthColor(0)
    const [r1, g1] = healthColor(100)
    expect(r0).toBeGreaterThan(g0)
    expect(g1).toBeGreaterThan(r1)
  })
  it('tethers only for |ρ| > 0.5, both signs', () => {
    const R = [
      [1, 0.9, 0.3],
      [0.9, 1, -0.75],
      [0.3, -0.75, 1],
    ]
    const t = tethers(3, (i, j) => R[i][j])
    expect(t.map((x) => [x.i, x.j])).toEqual([
      [0, 1],
      [1, 2],
    ])
    expect(t[0].strength).toBeCloseTo(0.8, 10)
  })
})

describe('slider', () => {
  const w = [0.5, 0.3, 0.2] // SOL, MEME, USDC
  const vol = [0.6, 3, 0]
  it('0.5 keeps current weights; ends move toward stables / toward vol', () => {
    expect(sliderWeights(w, vol, 0.5)).toEqual(w)
    const def = sliderWeights(w, vol, 1)
    const deg = sliderWeights(w, vol, 0)
    expect(def[2]).toBeGreaterThan(0.9) // stables dominate
    expect(deg[1]).toBeGreaterThan(w[1]) // meme weight up
    for (const ws of [def, deg]) expect(ws.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12)
  })
  it('projected vol falls monotonically toward Defensive', () => {
    const bar = 900
    const k = Math.sqrt(bar / SECONDS_PER_YEAR)
    const sig = vol.map((v) => v * k)
    const rho = [
      [1, 0.7, 0],
      [0.7, 1, 0],
      [0, 0, 1],
    ]
    const cov = (i: number, j: number) => rho[i][j] * sig[i] * sig[j]
    const pv = [0, 0.25, 0.5, 0.75, 1].map((s) => portfolioVolAnn(sliderWeights(w, vol, s), cov, bar))
    for (let i = 1; i < pv.length; i++) expect(pv[i]).toBeLessThan(pv[i - 1])
  })
  it('covAccessor falls back to ρσσ when covariance is missing', () => {
    const r = {
      matrix: {
        ids: ['A', 'B'],
        rho: [
          [1, 0.5],
          [0.5, 1],
        ],
        cov: [
          [0.04, null],
          [null, 0.01],
        ],
        n: [],
        minConfidentSamples: 30,
      },
    }
    const c = covAccessor(r, [
      { mint: 'A', vol: 0.2 },
      { mint: 'B', vol: 0.1 },
    ])
    expect(c(0, 0)).toBe(0.04)
    expect(c(0, 1)).toBeCloseTo(0.5 * 0.2 * 0.1, 12)
  })
  it('zones split the arc into five', () => {
    expect([0, 0.19, 0.2, 0.5, 0.99, 1].map(zoneOf)).toEqual([0, 0, 1, 2, 4, 4])
  })
})
