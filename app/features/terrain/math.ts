/**
 * Pure terrain math: layout, visual encodings and the Degen ↔ Defensive slider.
 * No React, no three.js: unit-tested in math.test.ts.
 */
import type { AssetRisk, Candle, RiskResult } from './risk-types'

export const SECONDS_PER_YEAR = 365 * 24 * 3600
export const TETHER_MIN_RHO = 0.5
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

// --- candles ---------------------------------------------------------------------

export const UP = '#22C55E'
export const DOWN = '#EF4444'
export const FLAT = '#8A93A0'
/** |open→close| below this is a doji. */
export const DOJI = 0.0005
/** World height of one full scale unit (the 95th-percentile move). */
export const CANDLE_HEIGHT = 1.5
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
  /** heights above the terrain surface; the low sits on the ground */
  bodyLow: number
  bodyHigh: number
  top: number
  clampedTop: boolean
  clampedBottom: boolean
}

export function candleShape(c: Candle | null, scale: number): CandleShape {
  if (!c) return { bodyLow: 0, bodyHigh: 0.04, top: 0.04, clampedTop: false, clampedBottom: false }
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
    bodyLow,
    bodyHigh,
    top: Math.max(bodyHigh, y(c.h) - low),
    clampedTop: raw(c.h) > 1 + eps,
    clampedBottom: raw(c.l) < -1 - eps,
  }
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
 * `pitch` is degrees above the horizon, `fov` the vertical field of view in degrees.
 */
export function fitRadius(points: Vec3[], centreY: number, pitch: number, fov: number, aspect: number): number {
  const tanY = Math.tan((fov * Math.PI) / 360)
  const tanX = tanY * aspect
  const p = (pitch * Math.PI) / 180
  let r = 0
  for (let k = 0; k < 24; k++) {
    const t = (2 * Math.PI * k) / 24
    const [st, ct, sp, cp] = [Math.sin(t), Math.cos(t), Math.sin(p), Math.cos(p)]
    for (const [x, y0, z] of points) {
      const y = y0 - centreY
      const towards = cp * (x * st + z * ct) + sp * y
      const right = x * ct - z * st
      const up = cp * y - sp * (x * st + z * ct)
      r = Math.max(r, Math.abs(right) / (tanX * 0.93) + towards, Math.abs(up) / (tanY * 0.88) + towards)
    }
  }
  return Math.min(24, Math.max(5, r))
}

// --- labels ------------------------------------------------------------------------

export type LabelBox = { i: number; x: number; y: number; text: string }

/** Greedy: boxes come largest node first; one is dropped if it would overlap a box already placed. */
export function placeLabels<T extends LabelBox>(boxes: T[], showAll = false): T[] {
  if (showAll) return boxes
  const placed: T[] = []
  const half = (b: T) => b.text.length * 3.6 + 4
  for (const b of boxes)
    if (placed.every((p) => Math.abs(p.x - b.x) > half(p) + half(b) || Math.abs(p.y - b.y) > 16)) placed.push(b)
  return placed
}

// --- tethers -----------------------------------------------------------------------

export type Tether = { i: number; j: number; rho: number; strength: number }

/** Tethers between assets with |ρ| > 0.5; strength 0..1 maps 0.5..1. */
export function tethers(n: number, rho: (i: number, j: number) => number | null): Tether[] {
  const out: Tether[] = []
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const r = rho(i, j)
      if (r != null && Math.abs(r) > TETHER_MIN_RHO)
        out.push({ i, j, rho: r, strength: (Math.abs(r) - TETHER_MIN_RHO) / (1 - TETHER_MIN_RHO) })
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
