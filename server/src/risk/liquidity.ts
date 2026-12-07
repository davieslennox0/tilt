/**
 * Liquidity health (0–100) and safe max order.
 *
 * Components (each 0–100, weights renormalised over the ones we have):
 *   impact   40%  price impact of selling 100% of the position (Jupiter quote; CPMM estimate as fallback)
 *   depth    25%  position USD ÷ deepest-pool reserve
 *   cliff    20%  reserve change over 1h (liquidity cliff); needs reserve history
 *   velocity 15%  24h volume ÷ reserve (stale pools score low)
 * AMMs have no bid-ask spread, so impact replaces it.
 */
import { cpmmExitUsd } from '../portfolio/valuation.js'
import type { Quote } from '../jupiter/client.js'

/** log-scale map: value ≤ good → 100, ≥ bad → 0 (good < bad). */
export function logScore(value: number, good: number, bad: number): number {
  if (!(value > good)) return 100
  if (value >= bad) return 0
  return 100 * (1 - Math.log(value / good) / Math.log(bad / good))
}

export const HEALTH_WEIGHTS = { impact: 0.4, depth: 0.25, cliff: 0.2, velocity: 0.15 }

export type HealthInput = {
  quotedUsd: number
  reserveUsd: number
  volume24hUsd: number
  /** |impact| of a full exit, fraction */
  impact: number | null
  /** fractional reserve change over 1h (−0.3 = −30%), null if no history */
  reserveChange1h: number | null
}

export type Health = {
  score: number
  components: { impact: number | null; depth: number | null; cliff: number | null; velocity: number | null }
}

export function liquidityHealth(h: HealthInput): Health {
  const c = {
    impact: h.impact == null ? null : logScore(h.impact, 0.005, 0.2),
    depth: h.reserveUsd > 0 ? logScore(h.quotedUsd / h.reserveUsd, 0.001, 0.2) : 0,
    // 0% or growth → 100; −30% in an hour → 0
    cliff: h.reserveChange1h == null ? null : Math.max(0, Math.min(100, 100 * (1 + h.reserveChange1h / 0.3))),
    // turnover ≥ 1×/day → 100; ≤ 1%/day → 0  (inverse log scale)
    velocity: h.reserveUsd > 0 ? 100 - logScore(Math.max(h.volume24hUsd / h.reserveUsd, 1e-9), 0.01, 1) : null,
  }
  let wsum = 0
  let s = 0
  for (const k of Object.keys(HEALTH_WEIGHTS) as (keyof typeof HEALTH_WEIGHTS)[]) {
    if (c[k] != null) {
      wsum += HEALTH_WEIGHTS[k]
      s += HEALTH_WEIGHTS[k] * c[k]!
    }
  }
  return { score: wsum ? Math.round(s / wsum) : 0, components: c }
}

/** CPMM impact of selling V USD into a pool with reserve R: 1 − exit/V = V / (Q + V). */
export function cpmmImpact(quotedUsd: number, reserveUsd: number): number {
  if (!(quotedUsd > 0)) return 0
  const exit = cpmmExitUsd(quotedUsd, reserveUsd)
  return 1 - exit / quotedUsd
}

/** Largest USD size with CPMM impact ≤ cap: V/(Q+V) ≤ c  ⇔  V ≤ Q·c/(1−c). */
export function cpmmSafeMaxUsd(reserveUsd: number, cap = 0.01): number {
  return ((reserveUsd / 2) * cap) / (1 - cap)
}

export type SafeMax = { usd: number; units: number; source: 'jupiter' | 'cpmm'; quotes: number }

/**
 * Binary search the largest sell size (raw units) with impact ≤ cap, using live quotes.
 * Seeds the bracket from the CPMM estimate so it converges in a few quotes.
 */
export async function searchSafeMax(opts: {
  quote: (raw: bigint) => Promise<Quote | null>
  positionRaw: bigint
  decimals: number
  priceUsd: number
  reserveUsd: number
  cap?: number
  maxQuotes?: number
}): Promise<SafeMax | null> {
  const cap = opts.cap ?? 0.01
  const maxQuotes = opts.maxQuotes ?? 5
  const unit = 10 ** opts.decimals
  const toRaw = (usd: number) => BigInt(Math.max(1, Math.floor((usd / opts.priceUsd) * unit)))
  const toUnits = (raw: bigint) => Number(raw) / unit
  let quotes = 0
  const q = async (raw: bigint) => {
    quotes++
    return opts.quote(raw)
  }

  // whole position within cap?
  const full = await q(opts.positionRaw)
  if (!full) return null
  if (full.impact <= cap) return { usd: full.outUsd, units: toUnits(opts.positionRaw), source: 'jupiter', quotes }

  const seed = toRaw(cpmmSafeMaxUsd(opts.reserveUsd, cap))
  let lo = 0n
  let hi = opts.positionRaw
  let best: { raw: bigint; usd: number } | null = null
  let probe = seed > 0n && seed < hi ? seed : hi / 2n
  while (quotes < maxQuotes && hi - lo > 1n) {
    const r = await q(probe)
    if (r && r.impact <= cap) {
      lo = probe
      best = { raw: probe, usd: r.outUsd }
    } else {
      hi = probe
    }
    probe = (lo + hi) / 2n
  }
  if (!best) return { usd: 0, units: 0, source: 'jupiter', quotes }
  return { usd: best.usd, units: toUnits(best.raw), source: 'jupiter', quotes }
}
