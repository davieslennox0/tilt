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
      'Wallet scan and market map (picks the deepest xStocks, every 6 h): batch metadata (symbol, name, decimals, image, coingecko_coin_id) for up to 30 mints. A mint missing from the response is flagged "dark".',
    ttlMs: 60_000,
    phase: 'P1',
  },
  tokenPools: {
    path: '/onchain/networks/solana/tokens/{address}/pools',
    purpose:
      'Wallet scan and market map: list a token’s pools so we can pick the deepest one by reserve_in_usd (used by liquidity health, OHLCV and xStock drift).',
    ttlMs: 60_000,
    phase: 'P1',
  },
  tokenPrice: {
    path: '/onchain/simple/networks/solana/token_price/{addresses}',
    purpose: 'Wallet scan: USD price for each mint (batch, up to 30 per call). Also the live candle close: the app polls it every 15 s for the tokens on screen.',
    ttlMs: 15_000,
    phase: 'P1',
  },
  ohlcvMinute: {
    path: '/onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate={1|15}&limit={60|96}&currency=usd&token={mint}',
    purpose:
      'Risk (5m pulse, 1h, 24h): minute bars of each token’s price pool (the deepest, or a busy dollar-quoted one) for each holding, each market-map token and for the SOL and cbBTC benchmarks. Log returns feed volatility, correlation, beta and volume momentum; the same bars are the history row in focus mode.',
    ttlMs: 60_000,
    phase: 'P2',
  },
  ohlcvHour: {
    path: '/onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate={1|4}&limit={168|180}&currency=usd&token={mint}',
    purpose: 'Risk (7d, 30d): hour bars, same use as minute bars.',
    ttlMs: 10 * 60_000,
    phase: 'P2',
  },
  simplePrice: {
    path: '/simple/price?ids={coin_ids}&vs_currencies=usd&include_last_updated_at=true',
    purpose: 'xStock drift: CoinGecko aggregated price of each xStock coin, compared with its Solana DEX pool price.',
    ttlMs: 15_000,
    phase: 'P2',
  },
  coinsList: {
    path: '/coins/list?include_platform=true',
    purpose:
      'Registry: maps Solana mints to coin ids to identify xStocks (and later the copilot buy allowlist: USDC, cbBTC, xStocks). Only the derived mint map is cached.',
    ttlMs: 24 * 60 * 60_000,
    phase: 'P2',
  },
  coinsMarkets: {
    path: '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1',
    purpose:
      'Market search: orders the browse list of Solana assets by market cap. Pools and prices for the list come from tokens/multi.',
    ttlMs: 60 * 60_000,
    phase: 'P6',
  },
  walletPnl: {
    path: '/onchain/wallets/{address}/pnl?networks=solana',
    purpose: 'Focus mode: average buy price and unrealized PnL of the focused asset, when the wallet holds it.',
    ttlMs: 60_000,
    phase: 'P7',
  },
} as const

export const MULTI_BATCH = 30
