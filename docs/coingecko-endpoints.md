# CoinGecko endpoints used by Tilt

Base: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key` (server-side only; the app never calls CoinGecko).
All calls go through one token bucket (`CG_RPM`, 500/min, confirmed by `GET /key`) and a two-tier cache (in-memory LRU + SQLite).

_Generated from `server/src/coingecko/endpoints.ts` by `npm run cg:docs`. Do not edit by hand._

| Endpoint | Purpose | Cache TTL | Phase | id |
|---|---|---|---|---|
| `/ping` | Liveness check for the Pro API from /health. | 1 min | P1 | `ping` |
| `/key` | Boot check: confirms the Pro key, plan name and per-minute rate limit (CG_RPM is checked against it). | 10 min | P1 | `key` |
| `/onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Wallet scan: batch metadata (symbol, name, decimals, image, coingecko_coin_id) for up to 30 mints. A mint missing from the response is flagged "dark". | 1 min | P1 | `tokensMulti` |
| `/onchain/networks/solana/tokens/{address}/pools` | Wallet scan: list a token’s pools so we can pick the deepest one by reserve_in_usd (used by liquidity health, OHLCV and xStock drift). | 1 min | P1 | `tokenPools` |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Wallet scan: USD price for each mint (batch, up to 30 per call). | 15 s | P1 | `tokenPrice` |
