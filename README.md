# Tilt

Portfolio risk terrain for Solana Seeker. Monorepo: `app/` (Expo) and `server/` (Fastify).

Built for the Long Tail Hackathon (Superteam Earn). Android package `com.syketex.tilt`, by Syketex Technologies.

## What it does

1. **Connect** a wallet over Mobile Wallet Adapter; the backend scans native SOL, SPL and Token-2022 balances.
2. **Value** every holding at what it would actually fetch: a CPMM exit estimate from pool depth, replaced by a live Jupiter quote for the 10 largest positions. Dust and dark tokens are bucketed out.
3. **Measure risk** over 5m / 1h / 24h / 7d / 30d windows from CoinGecko on-chain OHLCV: log-return correlation and covariance, beta to SOL, HHI concentration, liquidity health 0-100, safe max order (≤1% impact, binary-searched with Jupiter), and xStock drift vs. the aggregated price.
4. **Render** it as a 3D terrain: elevation = volatility, size = weight, colour = liquidity health, pulse = volume momentum, tethers where |ρ| > 0.5. The Degen ↔ Defensive arc re-weights on-device from the cached covariance and flattens the terrain.
5. **Copilot** (Cerebras `gpt-oss-120b`, strict JSON schema) proposes up to 3 hedge cards from an anonymised metric summary. The server validates and re-prices every card; the model never builds a transaction.
6. **Swipe to execute**: instant batches are re-quoted and built from Jupiter `/build`, simulated, and signed + sent by the wallet in one MWA session. Thin exits become an app-driven TWAP with push reminders.
7. **Alerts**: every 60 s, watched wallets are checked for >30% pool-liquidity drops in 1h and xStock drift > 0.5%.

## Architecture

```
 Seeker phone (Expo / React Native)                         VPS (pm2 + Caddy)
 ┌───────────────────────────────────┐   HTTPS     ┌──────────────────────────────────────────┐
 │ Connect ─ MWA (wallet signs/sends) │ ─────────▶ │ api.pitchook.xyz  Fastify "tilt-api"      │
 │ Terrain (R3F, instanced meshes)   │            │  ├─ scan / risk / cards / execute / twap  │
 │ Copilot strip (swipe)             │ ◀───────── │  ├─ token buckets + tiered cache          │
 │ Activity · Alerts · TWAP          │  Expo push │  │   (LRU in memory → SQLite, size-capped) │
 └───────────────────────────────────┘            │  ├─ SQLite: reserves, activity, twaps,    │
             │ signed txs                         │  │   watchers                              │
             ▼                                    │  └─ 60 s alert poller · 30 s TWAP ticker   │
       Solana mainnet ◀── simulate / statuses ─── └──────┬──────────┬──────────┬──────────┬───┘
                                                         ▼          ▼          ▼          ▼
                                                   CoinGecko    Jupiter    Cerebras   Solana RPC
                                                   Pro API      Swap v2    (copilot)
```

The app never talks to CoinGecko, Jupiter or the LLM directly; every key lives in `server/.env`.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Upstream status, cache, Jupiter, LLM and alert stats |
| GET | `/wallet/:pubkey/scan` | Holdings with quoted vs exit value, illiquid and dust flags |
| GET | `/wallet/:pubkey/risk?tf=` | Terrain data: per-asset risk, ρ/cov matrix, portfolio beta/vol/HHI, xStock drift |
| GET | `/wallet/:pubkey/cards?tf=` | Up to 3 hedge cards (cached 120 s) |
| POST | `/execute/build` | Re-quote and build an instant batch (unsigned v0 txs) |
| POST | `/execute/report` | Record signatures, check on-chain status |
| POST | `/twap/create` | Freeze a TWAP plan (slices from full-size impact) |
| GET | `/wallet/:pubkey/twaps` | Plans and progress |
| POST | `/twap/:id/build` · `/report` · `/cancel` | Build the due slice · book it · stop the plan |
| GET | `/wallet/:pubkey/activity` | Built / executed / TWAP / alert history |
| POST | `/alerts/register` · `/alerts/unregister` | Expo push token for a wallet |

CoinGecko endpoints, purposes and TTLs: [`docs/coingecko-endpoints.md`](docs/coingecko-endpoints.md).

## Execution safety

- Buys are limited to an allowlist (USDC, cbBTC, gold, a few broad xStocks, plus xStocks already held), enforced server-side on every build.
- Every swap is re-quoted right before it is built. Quotes older than 20 s are refused, and the blockhash expires in about 50 slots (~20 s), so a stale build cannot land.
- Slippage = clamp(impact_bps × 1.5, 30, 300). Instant legs above 3% impact are refused and routed to TWAP.
- Every transaction is simulated before it is returned; compute limit = 1.2× the simulated units.
- The LLM sees symbols, weights and risk scores only: no address, mints, amounts or dollar values.

## Develop

```bash
cp .env.example server/.env   # fill CG_KEY, RPC_URL, CEREBRAS_API_KEY ...
cd server && npm ci && npm test && npm run dev
cd app && npm ci && npx expo start --dev-client
```

Heavy builds run in the GitHub Codespace; `server/scripts/deploy.sh` builds there and reloads pm2 on the VPS. Android builds: `eas build -p android --profile development|production`.
