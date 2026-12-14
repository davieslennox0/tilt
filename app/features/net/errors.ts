const CODES: Record<string, string> = {
  rate_limited: 'Too many requests. Wait a minute and try again.',
  upstream_error: 'Market data is unavailable right now. Try again in a moment.',
  coingecko_error: 'Market data is unavailable right now. Try again in a moment.',
  coingecko_gated: 'Market data is unavailable right now. Try again in a moment.',
  copilot_error: 'Suggestions are unavailable right now. Try again in a moment.',
  jupiter_unavailable: 'Swaps are unavailable right now. Try again in a moment.',
  jupiter_build_failed: "Jupiter couldn't prepare this swap. Refresh the quote to try again.",
  insufficient_usdc: "This wallet doesn't have that much USDC.",
  insufficient_sol: 'Not enough SOL for the network fee and token account. Add about 0.01 SOL and try again.',
  insufficient_balance: 'Your balance is too low for this swap. It may have changed since the quote.',
  asset_not_listed: "This asset isn't listed on CoinGecko, so Tilt can't buy it.",
  buy_not_allowlisted: "Tilt doesn't buy this asset as a hedge.",
  nothing_to_execute: 'Nothing left to sell. Tilt always keeps 0.02 SOL back for fees.',
  nothing_to_sell: 'Nothing left to sell. Tilt always keeps 0.02 SOL back for fees.',
  no_route: 'Jupiter has no route for it right now.',
  no_balance: 'You no longer hold it.',
  quote_stale: 'The quote got too old while building. Refresh it to try again.',
  price_moved: 'The price moved while building. Refresh the quote to try again.',
  slippage_cap: "The swap came back with more slippage than Tilt allows, so it wasn't offered.",
  slippage_exceeded: 'The price moved past the slippage limit. Refresh the quote to try again.',
  simulation_failed: 'A test run of the swap failed, so it was left out.',
  too_many_legs: 'Left out to keep the batch small enough to sign in time.',
  invalid_pubkey: "That isn't a Solana address.",
  not_due: "This slice isn't due yet.",
  not_found: 'This plan is no longer available on this phone.',
  twap_cancelled: 'This plan was cancelled.',
  twap_done: 'This plan is finished.',
  twap_complete: 'This plan is finished.',
}
export const OFFLINE = "Can't reach Tilt. Check your connection and try again."
export const UNKNOWN = 'Something went wrong. Try again.'

/** Server codes and system errors in words. Anything that looks like program output is never shown as it is. */
export function explain(message: string | undefined): string {
  const m = (message ?? '').replace(/^no_leg_built(: )?/, '').trim()
  const code = /^[a-z0-9_]+(?=:|$)/.exec(m)?.[0]
  if (code && CODES[code]) return CODES[code]
  if (code?.startsWith('impact_')) return 'The price impact is too high for one swap. Use TWAP or a smaller amount.'
  if (/network request failed|failed to fetch|fetch failed|load failed/i.test(m)) return OFFLINE
  if (/^HTTP 5/.test(m)) return CODES.upstream_error
  // our own sentences start with a capital letter and end with a full stop
  return /^[A-Z][^{}<>[\]]*\.$/.test(m) && !/exception|error:|undefined|null|\bat \S+:\d/i.test(m) ? m : UNKNOWN
}
