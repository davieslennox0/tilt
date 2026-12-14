import { describe, expect, it } from 'vitest'
import {
  axisShape,
  CANDLE_HEIGHT,
  candleColor,
  candleScale,
  candleShape,
  covAccessor,
  DOWN,
  elevation,
  fitRadius,
  FLAT,
  labelRect,
  liveBars,
  liveCandle,
  placeLabels,
  priceAxis,
  rowPlace,
  rowTheta,
  UP,
  widthFromLiquidity,
  layout,
  portfolioVolAnn,
  sliderWeights,
  SECONDS_PER_YEAR,
  tetherMin,
  tethers,
  topMovers,
  driftRing,
  tiltOffset,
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
    expect(tethers(3, (i, j) => R[i][j], tetherMin('7d')).map((x) => [x.i, x.j])).toEqual([[0, 1]])
    expect([tetherMin('30d'), tetherMin('24h'), tetherMin('5m')]).toEqual([0.75, 0.5, 0.5])
  })
  it('picks the biggest movers either way and skips flat or unknown ones', () => {
    expect(topMovers([0.01, -0.2, null, 0.05, 0, 0.1])).toEqual([1, 5, 3])
    expect(topMovers([null, 0.0006, 0.02])).toEqual([2])
  })
  it('phone tilt moves the camera both ways, within limits', () => {
    expect(tiltOffset(0, 0)).toEqual({ theta: 0, phi: 0 })
    expect(tiltOffset(0.1, -0.1).theta).toBeGreaterThan(0)
    expect(tiltOffset(0.1, -0.1).phi).toBeLessThan(0)
    expect(tiltOffset(9, -9)).toEqual({ theta: 1.1, phi: -0.45 })
  })
  it('drift ring grows with the gap, both signs, and stops at 1.5%', () => {
    expect(driftRing(0.01)).toBeGreaterThan(driftRing(0.002))
    expect(driftRing(-0.01)).toBe(driftRing(0.01))
    expect(driftRing(0.3)).toBe(driftRing(0.015))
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

describe('candles', () => {
  const k = (o: number, h: number, l: number, c: number) => ({ o, h, l, c, bars: 5, rollsAt: 0 })
  it('moves the close to the live price and stretches the extremes', () => {
    expect(liveCandle(k(100, 105, 98, 101), 107)).toMatchObject({ o: 100, h: 107, l: 98, c: 107 })
    expect(liveCandle(k(100, 105, 98, 101), null)).toMatchObject({ c: 101 })
    expect(liveCandle(null, 5)).toBeNull()
  })
  it('colours up, down and doji', () => {
    expect([candleColor(0.01), candleColor(-0.01), candleColor(0.0004), candleColor(null)]).toEqual([
      UP,
      DOWN,
      FLAT,
      FLAT,
    ])
  })
  it('shares one scale and clamps outliers beyond the 95th percentile', () => {
    const calm = Array.from({ length: 23 }, () => k(100, 102, 99, 101))
    const wild = k(100, 180, 100, 170)
    const scale = candleScale([...calm, wild])
    expect(scale).toBeCloseTo(0.02, 10)
    expect(candleShape(wild, scale)).toMatchObject({ clampedTop: true, clampedBottom: false })
    expect(candleShape(wild, scale).top).toBeCloseTo(CANDLE_HEIGHT, 10)
    expect(candleShape(calm[0], scale).clampedTop).toBe(false)
  })
  it('stands the low on the ground with the body inside the wick', () => {
    const s = candleShape(k(100, 102, 99, 101), 0.02)
    expect(s.bodyLow).toBeCloseTo(CANDLE_HEIGHT * 0.5, 10)
    expect(s.bodyHigh).toBeCloseTo(CANDLE_HEIGHT, 10)
    expect(s.top).toBeCloseTo(CANDLE_HEIGHT * 1.5, 10)
  })
  it('keeps a flat candle visible', () => {
    const s = candleShape(k(100, 100, 100, 100), 0.02)
    expect(s.bodyHigh - s.bodyLow).toBeGreaterThanOrEqual(0.04)
  })
  it('body width grows with liquidity', () => {
    expect(widthFromLiquidity(100_000)).toBeLessThan(widthFromLiquidity(10_000_000))
  })
})

describe('camera and labels', () => {
  it('moves back for wider scenes and narrower screens', () => {
    const a = fitRadius(
      [
        [2, 0, 0],
        [-2, 1, 0],
      ],
      0.5,
      38,
      45,
      1,
    )
    expect(
      fitRadius(
        [
          [4, 0, 0],
          [-4, 1, 0],
        ],
        0.5,
        38,
        45,
        1,
      ),
    ).toBeGreaterThan(a)
    expect(
      fitRadius(
        [
          [2, 0, 0],
          [-2, 1, 0],
        ],
        0.5,
        38,
        45,
        0.6,
      ),
    ).toBeGreaterThan(a)
  })
  it('moves a label that overlaps a more important one, and drops it when there is no room', () => {
    const b = [
      { i: 0, x: 100, y: 50, text: 'SOL' },
      { i: 1, x: 110, y: 55, text: 'WETH' },
      { i: 2, x: 200, y: 50, text: 'JUP' },
    ]
    expect(placeLabels(b, [], 0).map((l) => l.i)).toEqual([0, 2])
    const moved = placeLabels(b, [], 3)
    expect(moved.map((l) => l.i)).toEqual([0, 1, 2])
    expect(labelRect(moved[1]).y1).toBeLessThanOrEqual(labelRect(moved[0]).y0)
  })
  it('keeps labels off candle bodies, except the one that must show', () => {
    const body = { x0: 80, x1: 120, y0: 30, y1: 90 }
    const on = { i: 0, x: 100, y: 45, text: 'BONK' }
    expect(placeLabels([on], [body], 0)).toEqual([])
    expect(placeLabels([on], [body], 2)[0].y).toBeLessThanOrEqual(30)
    expect(placeLabels([{ ...on, must: true }], [{ ...body, y0: -500 }], 2)).toHaveLength(1)
  })
})

describe('focus mode', () => {
  const bar = (o: number, h: number, l: number, c: number) => ({ t: 0, o, h, l, c })
  it('gives the candle and its history one price axis', () => {
    const a = priceAxis([bar(100, 110, 95, 105), bar(105, 115, 100, 112), null])!
    expect(a).toEqual({ lo: 95, hi: 115 })
    const s = axisShape(bar(100, 110, 95, 105), a)
    expect(s.low).toBe(0)
    expect(s.bodyLow).toBeCloseTo(CANDLE_HEIGHT * 0.25, 10)
    expect(s.bodyHigh).toBeCloseTo(CANDLE_HEIGHT * 0.5, 10)
    expect(axisShape(bar(105, 115, 100, 112), a).top).toBeCloseTo(CANDLE_HEIGHT, 10)
    expect(priceAxis([])).toBeNull()
  })
  it('does not stretch a flat price to full height', () => {
    const a = priceAxis([bar(100, 100, 100, 100)])!
    expect(a.hi - a.lo).toBeCloseTo(0.1, 10)
    const s = axisShape(bar(100, 100, 100, 100), a)
    expect(s.bodyHigh - s.bodyLow).toBeGreaterThanOrEqual(0.04 - 1e-12)
  })
  it('moves only the newest bar with the live price', () => {
    const b = liveBars([bar(1, 2, 1, 2), bar(2, 3, 2, 2)], 4)
    expect(b[0]).toEqual(bar(1, 2, 1, 2))
    expect(b[1]).toMatchObject({ o: 2, h: 4, l: 2, c: 4 })
    expect(liveBars([], 4)).toEqual([])
  })
  it('runs the row across the map and looks along it from the near side', () => {
    const p = rowPlace({ x: 3, z: 0, width: 0.5 }, 96)
    expect([p.dx, p.dz]).toEqual([-1, -0])
    const t = rowTheta(p, 0.6)
    // the camera stands on the focused candle's side of the map
    expect(Math.sin(t)).toBeGreaterThan(0.5)
    expect(Math.abs(t - 0.6)).toBeLessThanOrEqual(Math.PI)
  })
})
