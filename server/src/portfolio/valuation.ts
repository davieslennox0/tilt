/**
 * Liquidation-adjusted value.
 *
 * Model the deepest pool as a constant-product AMM with quote-side depth
 * Q = reserve_in_usd / 2. Selling a position quoted at V = balance × price
 * into it yields exit = Q·V / (Q + V) (fees ignored). As V ≪ Q, exit → V;
 * as V ≫ Q, exit → Q.
 *
 * The top holdings get a real Jupiter quote instead (exitSource "jupiter").
 */
export function cpmmExitUsd(quotedUsd: number, reserveUsd: number): number {
  const Q = reserveUsd / 2
  const V = quotedUsd
  if (!(Q > 0) || !(V > 0)) return 0
  return (Q * V) / (Q + V)
}

/** illiquid = exit is more than 10% below quoted */
export const ILLIQUID_RATIO = 0.9

/** Spam / dust thresholds: such positions go in "Other / dust" (out of correlation and terrain). */
export const DUST_MIN_EXIT_USD = 1
export const DUST_MIN_RESERVE_USD = 5_000

export function isIlliquid(quotedUsd: number, exitUsd: number) {
  return quotedUsd > 0 && exitUsd < ILLIQUID_RATIO * quotedUsd
}

export function isDust(h: { dark: boolean; exitUsd: number; reserveUsd: number | null }) {
  return h.dark || h.exitUsd < DUST_MIN_EXIT_USD || (h.reserveUsd ?? 0) < DUST_MIN_RESERVE_USD
}
