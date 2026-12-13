/**
 * App-driven TWAP. Jupiter Recurring can't take Token-2022 (xStocks) and has $100/$50
 * minimums, so Tilt schedules slices itself: the server keeps the plan and pings the
 * phone (Expo push) when a slice is due; the wallet signs each slice, freshly re-quoted.
 */
export const TWAP_TARGET_SLICE_IMPACT = 0.0075
export const TWAP_MIN_SLICES = 2
export const TWAP_MAX_SLICES = 12
/** A slice may move the pool more than an instant trade, but not much. */
export const TWAP_MAX_SLICE_IMPACT = 0.05

/** CPMM impact is ~linear for small trades, so n slices ≈ impact/n each. */
export function sliceCount(fullImpact: number | null): number {
  if (fullImpact == null || !(fullImpact > 0)) return TWAP_MIN_SLICES
  return Math.min(TWAP_MAX_SLICES, Math.max(TWAP_MIN_SLICES, Math.ceil(fullImpact / TWAP_TARGET_SLICE_IMPACT)))
}

export type TwapSell = { mint: string; totalRaw: string; soldRaw: string }

/** Raw amount for the next slice of one sell: an equal share, the last slice takes the remainder. */
export function sliceRaw(sell: TwapSell, slices: number, done: number): bigint {
  const total = BigInt(sell.totalRaw)
  const left = total - BigInt(sell.soldRaw)
  if (left <= 0n) return 0n
  if (done >= slices - 1) return left
  const each = total / BigInt(slices)
  return each < left ? each : left
}
