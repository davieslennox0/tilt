/**
 * Pure terrain math: layout, visual encodings and the Degen ↔ Defensive slider.
 * No React, no three.js: unit-tested in math.test.ts.
 */
import type { AssetRisk, Bar, Candle, RiskResult, Timeframe } from './risk-types'

export const SECONDS_PER_YEAR = 365 * 24 * 3600
/** Longer windows are smoother, so more pairs look correlated: ask for more there. */
export const tetherMin = (tf: Timeframe) => (tf === '7d' || tf === '30d' ? 0.75 : 0.5)
export const WORLD = 3.6 // layout radius in world units
/** Candles closer than this overlap. */
const MIN_GAP = 0.95

// --- layout: correlated assets cluster together --------------------------------

/**
 * 2D layout where distance ≈ dissimilarity (1 − ρ). Stress minimisation by gradient
 * descent from a deterministic circular seed (biggest weight first), so the same
 * data always yields the same picture. Unknown ρ counts as uncorrelated.
 */
export function layout(
  ids: string[],
  rho: (i: number, j: number) => number | null,
  iterations = 300,
): [number, number][] {
  const n = ids.length
  if (n === 0) return []
  if (n === 1) return [[0, 0]]
  const p: [number, number][] = ids.map((_, i) => {
    const a = (2 * Math.PI * i) / n
    const r = 1 + 0.15 * (i % 3)
    return [r * Math.cos(a), r * Math.sin(a)]
  })
  const target = (i: number, j: number) => {
    const r = rho(i, j)
    return 0.35 + (1.65 * (1 - (r == null ? 0 : r))) / 2 // ρ=1 → 0.35, ρ=0 → 1.18, ρ=−1 → 2
  }
  for (let it = 0; it < iterations; it++) {
    const lr = 0.08 * (1 - it / iterations) + 0.01
    for (let i = 0; i < n; i++) {
      let gx = 0
      let gy = 0
      for (let j = 0; j < n; j++) {
        if (i === j) continue
        const dx = p[i][0] - p[j][0]
        const dy = p[i][1] - p[j][1]
        const d = Math.hypot(dx, dy) || 1e-6
        const e = d - target(i, j)
        gx += (e * dx) / d
        gy += (e * dy) / d
      }
      p[i][0] -= lr * gx
      p[i][1] -= lr * gy
    }
  }
  // centre and scale to fit WORLD
  const cx = p.reduce((s, q) => s + q[0], 0) / n
  const cy = p.reduce((s, q) => s + q[1], 0) / n
  const maxR = Math.max(...p.map(([x, y]) => Math.hypot(x - cx, y - cy)), 1e-6)
  const k = WORLD / maxR
  const q = p.map(([x, y]): [number, number] => [(x - cx) * k, (y - cy) * k])
  // strongly correlated assets would sit inside each other: push pairs apart to MIN_GAP
  for (let it = 0; it < 60; it++)
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const dx = q[j][0] - q[i][0]
        const dy = q[j][1] - q[i][1]
        const d = Math.hypot(dx, dy)
        if (d >= MIN_GAP) continue
        const ux = d > 1e-6 ? dx / d : Math.cos(i + j)
        const uy = d > 1e-6 ? dy / d : Math.sin(i + j)
        const push = (MIN_GAP - d) / 2
        q[i] = [q[i][0] - ux * push, q[i][1] - uy * push]
        q[j] = [q[j][0] + ux * push, q[j][1] + uy * push]
      }
  return q
}

// --- encodings -------------------------------------------------------------------

/** Elevation 0..1 from annualised vol (sqrt scale, saturates at 400%). Unknown vol → low stub. */
export function elevation(volAnn: number | null): number {
  if (volAnn == null) return 0.08
  return Math.sqrt(Math.min(Math.max(volAnn, 0), 4) / 4)
}

/** Smaller moves get no beam: a stablecoin's wobble is not news. */
const MIN_BEAM = 0.001

/** The n assets that moved most, either way, biggest first. */
export function topMovers(changes: (number | null)[], n = 3): number[] {
  return changes
    .map((c, i) => ({ i, move: c == null ? 0 : Math.abs(c) }))
    .filter((x) => x.move >= MIN_BEAM)
    .sort((a, b) => b.move - a.move)
    .slice(0, n)
    .map((x) => x.i)
}

/** How far the drift ring reaches past the candle: grows with |drift|, full size at 1.5%. */
export const driftRing = (drift: number) => 0.08 + 0.5 * Math.min(1, Math.abs(drift) / 0.015)

// --- candles ---------------------------------------------------------------------

export const UP = '#22C55E'
export const DOWN = '#EF4444'
export const FLAT = '#8A93A0'
/** |open→close| below this is a doji. */
export const DOJI = 0.0005
/** World height of one full scale unit (the 95th-percentile move). */
export const CANDLE_HEIGHT = 2.2
/** Quiet windows aren't magnified beyond this, so noise doesn't look like a move. */
const MIN_SCALE = 0.001

/** The candle with its close moved to the live price; extremes stretch to include it. */
export function liveCandle(c: Candle | null | undefined, price: number | null | undefined): Candle | null {
  if (!c || !(c.o > 0)) return null
  if (price == null || !(price > 0)) return c
  return { ...c, c: price, h: Math.max(c.h, price), l: Math.min(c.l, price) }
}

export const candleChange = (c: Candle | null | undefined) => (c && c.o > 0 ? c.c / c.o - 1 : null)

export function candleColor(change: number | null): string {
  if (change == null || Math.abs(change) < DOJI) return FLAT
  return change > 0 ? UP : DOWN
}

/** One shared vertical scale: the 95th percentile of each candle's furthest move from its open. */
export function candleScale(candles: (Candle | null)[]): number {
  const moves = candles
    .filter((c): c is Candle => !!c)
    .map((c) => Math.max(Math.abs(c.h / c.o - 1), Math.abs(c.l / c.o - 1), Math.abs(c.c / c.o - 1)))
    .sort((a, b) => a - b)
  if (!moves.length) return MIN_SCALE
  return Math.max(MIN_SCALE, moves[Math.ceil(moves.length * 0.95) - 1])
}

export type CandleShape = {
  /** heights above the terrain surface; on the full map the low sits on the ground */
  low: number
  bodyLow: number
  bodyHigh: number
  top: number
  clampedTop: boolean
  clampedBottom: boolean
}

export function candleShape(c: Candle | null, scale: number): CandleShape {
  if (!c) return { low: 0, bodyLow: 0, bodyHigh: 0.04, top: 0.04, clampedTop: false, clampedBottom: false }
  const raw = (p: number) => (p / c.o - 1) / scale
  const y = (p: number) => Math.min(1, Math.max(-1, raw(p))) * CANDLE_HEIGHT
  const low = y(c.l)
  const a = y(Math.min(c.o, c.c)) - low
  const b = y(Math.max(c.o, c.c)) - low
  const thin = Math.max(0, 0.04 - (b - a)) / 2 // keep a doji visible
  const bodyLow = Math.max(0, a - thin)
  const bodyHigh = Math.max(bodyLow + 0.04, b + thin)
  const eps = 1e-9
  return {
    low: 0,
    bodyLow,
    bodyHigh,
    top: Math.max(bodyHigh, y(c.h) - low),
    clampedTop: raw(c.h) > 1 + eps,
    clampedBottom: raw(c.l) < -1 - eps,
  }
}

// --- focus mode --------------------------------------------------------------------

/** Candles in the history row. */
export const ROW_BARS: Record<Timeframe, number> = { '5m': 30, '1h': 60, '24h': 96, '7d': 168, '30d': 180 }

export type Axis = { lo: number; hi: number }

/** Price range shared by the focused candle and its history, so equal heights mean equal prices. */
export function priceAxis(parts: (Pick<Bar, 'h' | 'l'> | null | undefined)[]): Axis | null {
  const ok = parts.filter((p): p is Pick<Bar, 'h' | 'l'> => !!p && p.l > 0)
  if (!ok.length) return null
  const lo = Math.min(...ok.map((p) => p.l))
  const hi = Math.max(...ok.map((p) => p.h))
  const pad = Math.max(0, (lo + hi) / 2000 - (hi - lo)) / 2 // a range under 0.1% isn't blown up to full height
  return { lo: lo - pad, hi: hi + pad }
}

export function axisShape(c: Pick<Bar, 'o' | 'h' | 'l' | 'c'>, a: Axis, minBody = 0.04): CandleShape {
  const y = (p: number) => (Math.min(1, Math.max(0, (p - a.lo) / (a.hi - a.lo))) || 0) * CANDLE_HEIGHT
  const b0 = y(Math.min(c.o, c.c))
  const b1 = y(Math.max(c.o, c.c))
  const thin = Math.max(0, minBody - (b1 - b0)) / 2
  const bodyLow = Math.max(0, b0 - thin)
  const bodyHigh = Math.max(bodyLow + minBody, b1 + thin)
  return {
    low: Math.min(bodyLow, y(c.l)),
    bodyLow,
    bodyHigh,
    top: Math.max(bodyHigh, y(c.h)),
    clampedTop: false,
    clampedBottom: false,
  }
}

/** The newest bar follows the live price between refreshes. */
export function liveBars(bars: Bar[], price: number | null | undefined): Bar[] {
  const last = bars.at(-1)
  if (!last || !price || !(price > 0)) return bars
  return [...bars.slice(0, -1), { ...last, c: price, h: Math.max(last.h, price), l: Math.min(last.l, price) }]
}

/** Where the history row runs: from just behind the focused candle, across the middle of the map. */
export type RowPlace = { x: number; z: number; dx: number; dz: number; gap: number; length: number; bars: number }

export function rowPlace(p: { x: number; z: number; width: number }, bars: number): RowPlace {
  const r = Math.hypot(p.x, p.z)
  const [dx, dz] = r > 0.6 ? [-p.x / r, -p.z / r] : [0, -1]
  return { x: p.x, z: p.z, dx, dz, gap: p.width / 2 + 0.15, length: Math.min(6.5, Math.max(4, bars * 0.16)), bars }
}

/** Camera angle that looks along the row, turned enough to see its side; whichever side is nearer to `from`. */
export function rowTheta(p: RowPlace, from: number): number {
  const ahead = Math.atan2(-p.dx, -p.dz)
  const near = (t: number) => from + Math.atan2(Math.sin(t - from), Math.cos(t - from))
  const [a, b] = [near(ahead + 0.75), near(ahead - 0.75)]
  return Math.abs(a - from) <= Math.abs(b - from) ? a : b
}

/** Body width from portfolio weight (0..1). */
export const widthFromWeight = (w: number) => 0.28 + 0.5 * Math.sqrt(Math.min(1, Math.max(0, w)))
/** Body width from pool depth: $30k → narrowest, $30M → widest, log scale. */
export function widthFromLiquidity(reserveUsd: number): number {
  const t = (Math.log10(Math.max(reserveUsd, 1)) - 4.5) / 3
  return 0.26 + 0.36 * Math.min(1, Math.max(0, t))
}

// --- camera ------------------------------------------------------------------------

export type Vec3 = [number, number, number]

/**
 * Closest orbit radius that keeps every point in view from any side, so auto-rotate never crops a candle.
 * `pitch` is degrees above the horizon, `fov` the vertical field of view in degrees. With `theta` only that side counts.
 */
export function fitRadius(
  points: Vec3[],
  centreY: number,
  pitch: number,
  fov: number,
  aspect: number,
  theta?: number,
): number {
  const tanY = Math.tan((fov * Math.PI) / 360)
  const tanX = tanY * aspect
  const p = (pitch * Math.PI) / 180
  let r = 0
  const angles = theta == null ? Array.from({ length: 24 }, (_, k) => (2 * Math.PI * k) / 24) : [theta]
  for (const t of angles) {
    const [st, ct, sp, cp] = [Math.sin(t), Math.cos(t), Math.sin(p), Math.cos(p)]
    for (const [x, y0, z] of points) {
      const y = y0 - centreY
      const towards = cp * (x * st + z * ct) + sp * y
      const right = x * ct - z * st
      const up = cp * y - sp * (x * st + z * ct)
      r = Math.max(r, Math.abs(right) / (tanX * 0.98) + towards, Math.abs(up) / (tanY * 0.9) + towards)
    }
  }
  return Math.min(24, Math.max(theta == null ? 5 : 3, r))
}

/** Phone tilt (radians away from how it is usually held) to camera movement: boosted, with a limit each way. */
export function tiltOffset(side: number, fwd: number): { theta: number; phi: number } {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(-max, v))
  return { theta: clamp(side * 2.2, 1.1), phi: clamp(fwd * 1.2, 0.45) }
}

// --- labels ------------------------------------------------------------------------

export type Rect = { x0: number; y0: number; x1: number; y1: number }
/** (x, y) is the middle of the text's bottom edge. `must` labels are never dropped. */
export type LabelBox = { i: number; x: number; y: number; text: string; rho?: boolean; must?: boolean }

const LABEL_H = 16
const NUDGE = 13
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

export function labelRect(b: LabelBox): Rect {
  const half = b.text.length * 3.6 + 4
  return { x0: b.x - half, x1: b.x + half, y0: b.y - LABEL_H, y1: b.y }
}

/**
 * Greedy, most important first. A label that would cover a candle body or another label moves up a little,
 * at most `nudges` times, and is dropped if there is still no room.
 */
export function placeLabels<T extends LabelBox>(boxes: T[], bodies: Rect[] = [], nudges = 2): T[] {
  const out: T[] = []
  const taken: Rect[] = []
  for (const b of boxes) {
    let spot: T | null = null
    for (let k = 0; k <= nudges && !spot; k++) {
      const at = { ...b, y: b.y - k * NUDGE }
      const r = labelRect(at)
      if (![...taken, ...bodies].some((o) => overlaps(r, o))) spot = at
    }
    if (!spot && b.must) spot = b
    if (!spot) continue
    out.push(spot)
    taken.push(labelRect(spot))
  }
  return out
}

// --- tethers -----------------------------------------------------------------------

export type Tether = { i: number; j: number; rho: number; strength: number }

/** Tethers between assets with |ρ| > min; strength 0..1 maps min..1. */
export function tethers(n: number, rho: (i: number, j: number) => number | null, min = 0.5): Tether[] {
  const out: Tether[] = []
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const r = rho(i, j)
      if (r != null && Math.abs(r) > min) out.push({ i, j, rho: r, strength: (Math.abs(r) - min) / (1 - min) })
    }
  return out
}

// --- slider ----------------------------------------------------------------------

export const ZONES = ['Degen', 'Aggressive', 'Balanced', 'Cautious', 'Defensive'] as const
/** Projected annualised vol above this is "high risk": crossing it fires a heavy haptic. */
export const RISK_THRESHOLD = 0.6

export function zoneOf(s: number): number {
  return Math.min(ZONES.length - 1, Math.floor(Math.min(Math.max(s, 0), 0.9999) * ZONES.length))
}

/**
 * Target weights for slider position s ∈ [0,1]; 0.5 = current portfolio.
 * Defensive end: inverse-variance (stables dominate). Degen end: tilt toward vol.
 * Vol floor of 10% keeps stables from taking literally everything.
 */
export function sliderWeights(w: number[], volAnn: (number | null)[], s: number): number[] {
  const vol = volAnn.map((v) => (v == null ? 1 : Math.max(v, 0)))
  const norm = (xs: number[]) => {
    const t = xs.reduce((a, b) => a + b, 0)
    return t > 0 ? xs.map((x) => x / t) : xs
  }
  const cur = norm(w)
  const def = norm(cur.map((x, i) => x / (vol[i] ** 2 + 0.01)))
  const deg = norm(cur.map((x, i) => x * (vol[i] + 0.05)))
  const mix = (a: number[], b: number[], t: number) => a.map((x, i) => x + (b[i] - x) * t)
  if (s >= 0.5) return mix(cur, def, Math.min(1, (s - 0.5) * 2))
  return mix(cur, deg, Math.min(1, (0.5 - s) * 2))
}

/**
 * Covariance accessor over assets (per-bar). Missing cells fall back to ρ·σi·σj, then 0.
 * `vol` is per-bar σ.
 */
export function covAccessor(r: Pick<RiskResult, 'matrix'>, assets: Pick<AssetRisk, 'mint' | 'vol'>[]) {
  const idx = assets.map((a) => r.matrix.ids.indexOf(a.mint))
  return (i: number, j: number): number => {
    const a = idx[i]
    const b = idx[j]
    if (a < 0 || b < 0) return 0
    const c = r.matrix.cov[a]?.[b]
    if (c != null) return c
    const rho = r.matrix.rho[a]?.[b]
    const si = assets[i].vol ?? 0
    const sj = assets[j].vol ?? 0
    return rho != null ? rho * si * sj : i === j ? si * si : 0
  }
}

/** Annualised portfolio vol sqrt(wᵀΣw) for weights w. */
export function portfolioVolAnn(w: number[], cov: (i: number, j: number) => number, barSeconds: number): number {
  let v = 0
  for (let i = 0; i < w.length; i++) for (let j = 0; j < w.length; j++) v += w[i] * w[j] * cov(i, j)
  return Math.sqrt(Math.max(v, 0)) * Math.sqrt(SECONDS_PER_YEAR / barSeconds)
}
