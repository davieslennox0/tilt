# Tilt

Portfolio risk terrain for Solana Seeker. Monorepo: `app/` (Expo) and `server/` (Fastify).

Built for the Long Tail Hackathon (Superteam Earn). Android package `com.syketex.tilt`, by Syketex Technologies.

<p>
  <img src="store-assets/screenshots/01-market.png" width="32%" alt="Market terrain">
  <img src="store-assets/screenshots/02-portfolio.png" width="32%" alt="My portfolio with the Risk Dial and a hedge card">
  <img src="store-assets/screenshots/04-focus.png" width="32%" alt="Focus mode on one asset">
</p>

[Website](https://pitchook.xyz) · [Download the APK](https://pitchook.xyz/tilt.apk) · [Demo video](https://github.com/davieslennox0/tilt/releases/tag/demo-v4) · [Submission notes](docs/submission.md)

## What it does

1. **Connect** a wallet over Mobile Wallet Adapter; the backend scans native SOL, SPL and Token-2022 balances.
2. **Value** every holding at what it would actually fetch: a CPMM exit estimate from pool depth, replaced by a live Jupiter quote for the 10 largest positions. Dust and dark tokens are bucketed out.
3. **Measure risk** over 5m / 1h / 24h / 7d / 30d windows from CoinGecko on-chain OHLCV: log-return correlation and covariance, beta to SOL, HHI concentration, liquidity health 0-100, safe max order (≤1% impact, binary-searched with Jupiter), and xStock drift vs. the aggregated price.
4. **Render** it as a 3D terrain of candlesticks: each asset is one candle for the chosen window (open, high, low from CoinGecko OHLCV, close = live price, polled every 15 s) on one shared % scale. Ground height = volatility, body width = portfolio weight or pool depth, lines between candle tops where |ρ| > 0.5 (> 0.75 on 7d and 30d), a light beam over the window's three biggest movers, amber dot = US market closed. Tapping the US market pill shows only xStocks, each with an amber ring sized by its drift from CoinGecko's aggregated price. The Degen ↔ Defensive arc re-weights on-device from the cached covariance.
   - **Market map** works without a wallet: liquid xStocks and majors, plus up to 10 assets you add through **search** (any CoinGecko-listed Solana token with ≥ $25k of pool depth).
5. **Copilot** (Cerebras `gpt-oss-120b`, strict JSON schema) proposes up to 3 hedge cards from an anonymised metric summary. The server validates and re-prices every card; the model never builds a transaction.
6. **Swipe to review**: a confirm sheet shows each leg (amounts, minimum received, impact, slippage, route) with a countdown. Confirming signs exactly that build in one MWA session; an expired quote must be refreshed first. Thin exits become an app-driven TWAP, tracked in Activity.
7. **Alerts**: every 60 s, watched wallets are checked for >30% pool-liquidity drops in 1h and xStock drift > 0.5%.

8. **View any wallet**: paste an address, or tap **Try a demo wallet**, to see its terrain, risk and hedge cards without connecting. It's read-only, and the last address is remembered.
9. **Simulate any hedge card**: Tilt builds the exact transaction and runs it against mainnet's current state, then shows the expected amounts, price impact, slippage cap, compute units and transaction size. For a TWAP it runs the first slice and shows the schedule. Nothing is signed or sent.

### Try it without funds

1. Install the APK and tap **Try a demo wallet**.
2. Move the Risk Dial, then tap **Simulate** on a hedge card.
3. Tap **Market** and open any asset.

To trade, connect your own wallet. Every swap is yours to approve.

## Architecture

```mermaid
flowchart LR
  subgraph phone["Seeker / Android (Expo, React Native)"]
    terrain["3D candle terrain<br/>react-three-fiber"]
    search["Asset search"]
    cards["Hedge cards + confirm sheet"]
    activity["Activity, alerts, TWAP"]
    wallet["Wallet app<br/>(Mobile Wallet Adapter)"]
  end
  subgraph vps["Backend (Fastify, pm2 + Caddy)"]
    api["REST API"]
    cache["Rate limiter + cache<br/>memory, then SQLite"]
    jobs["Alert poller 60 s<br/>TWAP ticker 30 s"]
    db[("SQLite<br/>reserves, activity,<br/>TWAPs, watchers")]
  end
  cg["CoinGecko Pro API"]
  jup["Jupiter Swap"]
  llm["Cerebras LLM"]
  rpc["Solana RPC"]
  terrain & search & cards & activity <-->|HTTPS| api
  api --> cache --> cg
  api --> jup
  api -->|"anonymised metrics only"| llm
  api -->|"balances, simulate, status"| rpc
  api <--> db
  jobs <--> db
  jobs --> cache
  cards -->|"unsigned transactions"| wallet
  wallet -->|"signs and sends"| chain["Solana mainnet"]
```

The app never talks to CoinGecko, Jupiter or the LLM directly; every key lives in `server/.env`.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Upstream status, cache, Jupiter, LLM and alert stats |
| GET | `/wallet/:pubkey/scan` | Holdings with quoted vs exit value, illiquid and dust flags |
| GET | `/wallet/:pubkey/risk?tf=` | Terrain data: per-asset risk, ρ/cov matrix, portfolio beta/vol/HHI, xStock drift |
| GET | `/market/risk?tf=&add=` | Market map: xStocks, majors and up to 10 added mints |
| GET | `/market/search?q=` | Find listed Solana assets; empty `q` = browse list |
| GET | `/prices?mints=` | Live prices for the candles on screen (15 s cache) |
| GET | `/asset/:mint/history?tf=` | Focus mode: the timeframe's candles (30×1m, 60×1m, 96×15m, 168×1h, 180×4h) |
| GET | `/asset/:mint/impact` | Focus mode: Jupiter price impact of selling $100, $1k and $10k (60 s cache) |
| GET | `/wallet/:pubkey/pnl/:mint` | Focus mode: average buy price from CoinGecko, the basis for unrealized PnL |
| POST | `/execute/buy` | Re-quote and build a USDC → asset swap for the wallet to sign |
| GET | `/wallet/:pubkey/cards?tf=` | Up to 3 hedge cards (cached 120 s) |
| POST | `/execute/build` | Re-quote and build an instant batch (unsigned v0 txs) |
| POST | `/execute/simulate` | Build a card's exact transactions for any address and test-run them; returns results, never a transaction |
| POST | `/execute/report` | Record signatures, check on-chain status |
| POST | `/twap/create` | Freeze a TWAP plan (slices from full-size impact) |
| GET | `/wallet/:pubkey/twaps` | Plans and progress |
| POST | `/twap/:id/build` · `/report` · `/cancel` | Build the due slice · book it · stop the plan |
| GET | `/wallet/:pubkey/activity` | Built / executed / TWAP / alert history |
| POST | `/alerts/register` · `/alerts/unregister` | Expo push token for a wallet |

## CoinGecko endpoints

| Endpoint | What Tilt uses it for |
|---|---|
| `/ping` | API health check |
| `/key` | Confirms plan and rate limit at boot |
| `/onchain/networks/solana/tokens/multi/{addresses}` | Token metadata and top pools for wallets, the market map and search results |
| `/onchain/networks/solana/tokens/{address}/pools` | Finds the deepest pool for each token, and the cleanest one to price it from |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Live candle close and holding prices, polled every 15 s |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute` | Candles and returns for 5m, 1h and 24h |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | Candles and returns for 7d and 30d |
| `/simple/price` | Aggregated xStock price, compared with the DEX price to detect drift |
| `/coins/list` | Maps Solana mints to listed coins: search index and xStock registry |
| `/coins/markets` | Orders the browse list by market cap |
| `/onchain/wallets/{address}/pnl` | Average buy price of the asset in focus, from which Tilt works out unrealized PnL |

Cache times: [`docs/coingecko-endpoints.md`](docs/coingecko-endpoints.md).

## Execution safety

- Buys are limited to an allowlist (USDC, cbBTC, gold, a few broad xStocks, plus xStocks already held), enforced server-side on every build.
- Every swap is re-quoted right before it is built. Quotes older than 20 s are refused, and the blockhash expires in about 50 slots (~20 s), so a stale build cannot land.
- The build is checked against that quote: if its price or enforced minimum is worse than the slippage cap allows, the leg is dropped. A quote that states no price impact counts as total impact, not zero.
- Priority fee: at least 0.1 lamport per compute unit, at most 0.002 SOL per transaction.
- Slippage = clamp(impact_bps × 1.5, 30, 300). An xStock trading more than 0.5% away from CoinGecko's aggregated price gets that gap added to its cap (still 300 at most), and the confirm sheet says so. Instant legs above 3% impact are refused and routed to TWAP.
- Legs are built side by side, at most 2 sells × 2 buys per card, so the whole batch is signed in one wallet session while its prices hold.
- Every transaction is simulated before it is returned; compute limit = 1.2× the simulated units.
- **Verification.** Swaps and TWAP slices were verified by mainnet transaction simulation: the exact transactions, built from real Jupiter routes, were run with `simulateTransaction` (`sigVerify: false`, `replaceRecentBlockhash: true`). Every simulation in the final run passed.
- The LLM sees symbols, weights and risk scores only: no address, mints, amounts or dollar values.

## Security

- **Keys:** CoinGecko, RPC and LLM keys live only in `server/.env`, which is gitignored. The APK contains none, and every release is scanned for them. The app's only API host is `api.pitchook.xyz`.
- **Non-custodial:** the server returns unsigned transactions whose only signer is the wallet named in the request. The model can suggest a card but can't build, price or size a transaction.
- **Viewing is read-only:** simulating for an address returns amounts and costs, never a transaction. Signing needs a connected wallet.
- **Limits:** 300 requests a minute per address, 30 for swap and TWAP routes, no cross-origin access, 32 KB crash reports.
- **Private by device:** wallet addresses are public, so TWAP plans and activity are tied to a random ID made by the app. A stranger who knows your address can't list, add or cancel them. Only a hash of the ID is stored.
- **Outages:** if CoinGecko is down or slow, the API returns the last good answer marked `stale`, and the app shows its time.
- **Crash reports** have wallet addresses and signatures removed on the phone, and can only be read on the server.
- **Permissions:** internet, network state, vibration.

## Develop

```bash
cp .env.example server/.env   # fill CG_KEY, RPC_URL, CEREBRAS_API_KEY ...
cd server && npm ci && npm test && npm run dev
cd app && npm ci && npx expo start --dev-client
```

Builds run in GitHub Actions. Pushing under `server/` tests and builds the API (`server.yml`); `server/scripts/deploy.sh` installs that build on the VPS and reloads pm2. Pushing under `app/` runs the app checks (`app.yml`); running that workflow by hand on `main` also builds the signed release APK.

**Website:** pushing a change under `site/` to `main` builds and checks it in GitHub Actions (`.github/workflows/site.yml`). Publish the result on the server with `site/deploy.sh`.
