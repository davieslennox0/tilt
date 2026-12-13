# CoinGecko endpoints used by Tilt

Base: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key` (server-side only; the app never calls CoinGecko).
All calls go through one token bucket (`CG_RPM`, 500/min, confirmed by `GET /key`) and a two-tier cache (in-memory LRU + SQLite).

_Generated from `server/src/coingecko/endpoints.ts` by `npm run cg:docs`. Do not edit by hand._

| Endpoint | Purpose | Cache TTL | Phase | id |
|---|---|---|---|---|
| `/ping` | Liveness check for the Pro API from /health. | 1 min | P1 | `ping` |
| `/key` | Boot check: confirms the Pro key, plan name and per-minute rate limit (CG_RPM is checked against it). | 10 min | P1 | `key` |
| `/onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Wallet scan and market map (picks the deepest xStocks, every 6 h): batch metadata (symbol, name, decimals, image, coingecko_coin_id) for up to 30 mints. A mint missing from the response is flagged "dark". | 1 min | P1 | `tokensMulti` |
| `/onchain/networks/solana/tokens/{address}/pools` | Wallet scan and market map: list a token’s pools so we can pick the deepest one by reserve_in_usd (used by liquidity health, OHLCV and xStock drift). | 1 min | P1 | `tokenPools` |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Wallet scan: USD price for each mint (batch, up to 30 per call). Also the live candle close: the app polls it every 15 s for the tokens on screen. | 15 s | P1 | `tokenPrice` |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate={1|15}&limit={60|96}&currency=usd&token={mint}` | Risk (5m pulse, 1h, 24h): minute bars of each token’s price pool (the deepest, or a busy dollar-quoted one) for each holding, each market-map token and for the SOL and cbBTC benchmarks. Log returns feed volatility, correlation, beta and volume momentum; the same bars are the history row in focus mode. | 1 min | P2 | `ohlcvMinute` |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate={1|4}&limit={168|180}&currency=usd&token={mint}` | Risk (7d, 30d): hour bars, same use as minute bars. | 10 min | P2 | `ohlcvHour` |
| `/simple/price?ids={coin_ids}&vs_currencies=usd&include_last_updated_at=true` | xStock drift: CoinGecko aggregated price of each xStock coin, compared with its Solana DEX pool price. | 15 s | P2 | `simplePrice` |
| `/coins/list?include_platform=true` | Registry: maps Solana mints to coin ids to identify xStocks (and later the copilot buy allowlist: USDC, cbBTC, xStocks). Only the derived mint map is cached. | 1440 min | P2 | `coinsList` |
| `/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1` | Market search: orders the browse list of Solana assets by market cap. Pools and prices for the list come from tokens/multi. | 60 min | P6 | `coinsMarkets` |
| `/onchain/wallets/{address}/pnl?networks=solana` | Focus mode: average buy price and unrealized PnL of the focused asset, when the wallet holds it. | 1 min | P7 | `walletPnl` |
