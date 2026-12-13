/**
 * Pure terrain math: layout, visual encodings and the Degen ↔ Defensive slider.
 * No React, no three.js: unit-tested in math.test.ts.
 */
import type { AssetRisk, RiskResult } from './risk-types'

export const SECONDS_PER_YEAR = 365 * 24 * 3600
export const TETHER_MIN_RHO = 0.5
export const WORLD = 5.5 // layout radius in world units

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
  const k = (WORLD * 0.8) / maxR
  return p.map(([x, y]) => [(x - cx) * k, (y - cy) * k])
}

// --- encodings -------------------------------------------------------------------

/** Elevation 0..1 from annualised vol (sqrt scale, saturates at 400%). Unknown vol → low stub. */
export function elevation(volAnn: number | null): number {
  if (volAnn == null) return 0.08
  return Math.sqrt(Math.min(Math.max(volAnn, 0), 4) / 4)
}

/** Node radius in world units from portfolio weight. */
export function nodeRadius(weight: number): number {
  return 0.16 + 0.75 * Math.sqrt(Math.max(0, weight))
}

/** Pulse frequency (Hz) from volume momentum: steady ≈ 0.9 Hz, hot ≈ 3 Hz. */
export function pulseHz(momentum: number | null): number {
  return 0.4 + 0.5 * Math.min(Math.max(momentum ?? 1, 0), 5)
}

const RED = [0xf8, 0x71, 0x71]
const AMBER = [0xf5, 0xa5, 0x24]
const GREEN = [0x4a, 0xde, 0x80]

/** Liquidity health 0–100 → red → amber → green, as [r,g,b] in 0..1. */
export function healthColor(score: number): [number, number, number] {
  const t = Math.min(Math.max(score, 0), 100) / 100
  const [a, b, u] = t < 0.5 ? [RED, AMBER, t / 0.5] : [AMBER, GREEN, (t - 0.5) / 0.5]
  return [0, 1, 2].map((i) => (a[i] + (b[i] - a[i]) * u) / 255) as [number, number, number]
}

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
