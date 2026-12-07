/**
 * Every CoinGecko endpoint Tilt calls, with purpose and cache TTL.
 * docs/coingecko-endpoints.md is generated from this table (npm run cg:docs),
 * so the two never drift.
 */
export type EndpointId = keyof typeof ENDPOINTS

export const ENDPOINTS = {
  ping: {
    path: '/ping',
    purpose: 'Liveness check for the Pro API from /health.',
    ttlMs: 60_000,
    phase: 'P1',
  },
  key: {
    path: '/key',
    purpose: 'Boot check: confirms the Pro key, plan name and per-minute rate limit (CG_RPM is checked against it).',
    ttlMs: 10 * 60_000,
    phase: 'P1',
  },
  tokensMulti: {
    path: '/onchain/networks/solana/tokens/multi/{addresses}?include=top_pools',
    purpose:
      'Wallet scan: batch metadata (symbol, name, decimals, image, coingecko_coin_id) for up to 30 mints. A mint missing from the response is flagged "dark".',
    ttlMs: 60_000,
    phase: 'P1',
  },
  tokenPools: {
    path: '/onchain/networks/solana/tokens/{address}/pools',
    purpose: 'Wallet scan: list a token’s pools so we can pick the deepest one by reserve_in_usd (used by liquidity health, OHLCV and xStock drift).',
    ttlMs: 60_000,
    phase: 'P1',
  },
  tokenPrice: {
    path: '/onchain/simple/networks/solana/token_price/{addresses}',
    purpose: 'Wallet scan: USD price for each mint (batch, up to 30 per call).',
    ttlMs: 15_000,
    phase: 'P1',
  },
} as const

export const MULTI_BATCH = 30
