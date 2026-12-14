/**
 * Pure risk math over OHLCV bars. No I/O; everything here is unit-tested.
 *
 * Alignment: bars are placed on a fixed grid (step = bar seconds) spanning the
 * window. A missing onchain bar means "no trades", so the last close carries
 * forward; leading gaps stay empty. A return exists at t when both t and t-1
 * have a price. Returns are winsorized, so one bad print can't pass for volatility.
 * Pairwise statistics use only the return pairs both assets have.
 */

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number }

export type Aligned = {
  /** grid timestamps (seconds), ascending */
  grid: number[]
  /** log return per grid step (index i = return from grid[i-1] to grid[i]); null where unavailable */
  returns: (number | null)[]
  /** bars that actually traded inside the window (not carried forward) */
  observed: number
  /** volume per grid step (0 where no bar) */
  volume: number[]
  closes: (number | null)[]
  /** returns the 5σ limit pulled in */
  clipped: number
}

/** Grid from `end` back `n` steps of `stepSec`, aligned to the step. */
export function makeGrid(endSec: number, stepSec: number, n: number): number[] {
  const last = Math.floor(endSec / stepSec) * stepSec
  return Array.from({ length: n }, (_, i) => last - (n - 1 - i) * stepSec)
}

export function align(bars: Bar[], grid: number[], stepSec: number): Aligned {
  const byT = new Map<number, Bar>()
  for (const b of bars) byT.set(Math.floor(b.t / stepSec) * stepSec, b)
  // seed carry-forward with the latest bar before the window, if any
  const before = bars.filter((b) => b.t < grid[0]).sort((a, b) => b.t - a.t)[0]
  let last: number | null = before && before.c > 0 ? before.c : null
  const closes: (number | null)[] = []
  const volume: number[] = []
  let observed = 0
  for (const t of grid) {
    const b = byT.get(t)
    if (b && b.c > 0) {
      last = b.c
      observed++
    }
    closes.push(last)
    volume.push(b ? b.v : 0)
  }
  const returns = closes.map((c, i) => {
    const p = i > 0 ? closes[i - 1] : null
    return c != null && p != null && c > 0 && p > 0 ? Math.log(c / p) : null
  })
  const limited = winsorize(returns)
  const clipped = limited.filter((r, i) => r !== returns[i]).length
  return { grid, returns: limited, observed, volume, closes, clipped }
}

export const WINSOR_SIGMA = 5
/** Fewer moves than this can't show what a normal one looks like. */
const WINSOR_MIN_MOVES = 12

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Clips returns at ±5σ. σ is the robust one (1.4826 × median absolute deviation): the plain σ is inflated by the very
 * spikes it should catch, and in 60 bars hardly anything can be 5 of those away. Bars without a move don't count
 * towards σ, otherwise every real move of a quiet token would be clipped.
 */
export function winsorize(returns: (number | null)[], k = WINSOR_SIGMA): (number | null)[] {
  const moves = returns.filter((r): r is number => r != null && r !== 0)
  if (moves.length < WINSOR_MIN_MOVES) return returns
  const m = median(moves)
  const limit = k * 1.4826 * median(moves.map((r) => Math.abs(r - m)))
  if (!(limit > 0)) return returns
  return returns.map((r) => (r == null ? null : Math.min(m + limit, Math.max(m - limit, r))))
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length

/** Sample standard deviation; null with fewer than 2 points. */
export function stdev(xs: number[]): number | null {
  if (xs.length < 2) return null
  const m = mean(xs)
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
}

export function present(xs: (number | null)[]): number[] {
  return xs.filter((x): x is number => x != null)
}

/** Pairs where both series have a value. */
export function pairs(a: (number | null)[], b: (number | null)[]): [number[], number[]] {
  const x: number[] = []
  const y: number[] = []
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] != null && b[i] != null) {
      x.push(a[i]!)
      y.push(b[i]!)
    }
  }
  return [x, y]
}

/** Pearson correlation; null if fewer than 3 pairs or either side has zero variance. */
export function pearson(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length)
  if (n < 3) return null
  const mx = mean(x.slice(0, n))
  const my = mean(y.slice(0, n))
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx
    const dy = y[i] - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  if (sxx === 0 || syy === 0) return null
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)))
}

/** Sample covariance over pairs; null with fewer than 2 pairs. */
export function covariance(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length)
  if (n < 2) return null
  const mx = mean(x.slice(0, n))
  const my = mean(y.slice(0, n))
  let s = 0
  for (let i = 0; i < n; i++) s += (x[i] - mx) * (y[i] - my)
  return s / (n - 1)
}

export const MIN_CONFIDENT_SAMPLES = 30
/** With fewer traded bars than this, a volatility figure would rest on one or two prints, so none is given. */
export const MIN_VOL_TRADES = 5

export type Matrix = {
  ids: string[]
  /** Pearson ρ of log returns; null when undefined */
  rho: (number | null)[][]
  /** per-bar covariance of log returns (for client-side re-weighting); 0 between assets that share too few bars */
  cov: (number | null)[][]
  /** aligned return pairs behind each cell */
  n: number[][]
}

export function correlationMatrix(ids: string[], series: Map<string, Aligned>): Matrix {
  const k = ids.length
  const rho = Array.from({ length: k }, () => Array<number | null>(k).fill(null))
  const cov = Array.from({ length: k }, () => Array<number | null>(k).fill(null))
  const n = Array.from({ length: k }, () => Array<number>(k).fill(0))
  for (let i = 0; i < k; i++) {
    for (let j = i; j < k; j++) {
      const [x, y] = pairs(series.get(ids[i])!.returns, series.get(ids[j])!.returns)
      n[i][j] = n[j][i] = x.length
      // A handful of shared bars gives covariances that contradict each other, and portfolio vol could then fall to
      // zero after a small trim. Such a pair counts as unrelated; ρ is still reported, with its n.
      cov[i][j] = cov[j][i] = i !== j && x.length < MIN_CONFIDENT_SAMPLES ? 0 : covariance(x, y)
      rho[i][j] = rho[j][i] = i === j ? (stdev(x) ? 1 : null) : pearson(x, y)
    }
  }
  return { ids, rho, cov, n }
}

/** Portfolio log-return series (weights renormalised over assets with a return at each step). */
export function portfolioReturns(
  weights: Map<string, number>,
  series: Map<string, Aligned>,
  len: number,
): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < len; i++) {
    let wsum = 0
    let r = 0
    for (const [id, w] of weights) {
      const x = series.get(id)?.returns[i]
      if (x != null && w > 0) {
        wsum += w
        r += w * x
      }
    }
    out.push(wsum > 0 ? r / wsum : null)
  }
  return out
}

/** β = cov(rp, rb) / var(rb) */
export function beta(rp: (number | null)[], rb: (number | null)[]): { beta: number | null; n: number } {
  const [x, y] = pairs(rp, rb)
  const c = covariance(x, y)
  const v = covariance(y, y)
  return { beta: c != null && v ? c / v : null, n: x.length }
}

/** Herfindahl–Hirschman index of weights (0..1) and the effective number of positions. */
export function hhi(weights: number[]): { hhi: number; effectiveN: number } {
  const total = weights.reduce((s, w) => s + w, 0)
  if (!(total > 0)) return { hhi: 0, effectiveN: 0 }
  const h = weights.reduce((s, w) => s + (w / total) ** 2, 0)
  return { hhi: h, effectiveN: 1 / h }
}

/**
 * Volume momentum: average volume over the most recent quarter of the window vs
 * the earlier three quarters. 1 = steady, >1 accelerating. null without volume.
 */
export function volumeMomentum(volume: number[]): number | null {
  if (volume.length < 8) return null
  const q = Math.max(1, Math.floor(volume.length / 4))
  const recent = mean(volume.slice(-q))
  const earlier = mean(volume.slice(0, volume.length - q))
  if (!(earlier > 0)) return null
  return recent / earlier
}

/** Simple % change of the last close vs the close `stepsBack` grid steps earlier. */
export function priceChange(closes: (number | null)[], stepsBack: number): number | null {
  const last = closes[closes.length - 1]
  const prev = closes[closes.length - 1 - stepsBack]
  return last != null && prev != null && prev > 0 ? last / prev - 1 : null
}

export const SECONDS_PER_YEAR = 365 * 24 * 3600

/**
 * USD stablecoins are the numeraire: priced through a SOL pool they pick up SOL
 * noise (~0.2% per 15m on the SOL/USDC pool), which would draw fake volatility and
 * fake SOL correlation. They get a flat $1 series instead (vol 0, ρ undefined).
 */
export const STABLE_MINTS = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD (Token-2022)
  'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', // USDS
  'USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB', // USD1
])

export function flatBars(grid: number[], price = 1): Bar[] {
  return grid.map((t) => ({ t, o: price, h: price, l: price, c: price, v: 0 }))
}
