# Tilt: Long Tail Hackathon submission (draft)

**Track:** Seeker Mobile Apps

**One-liner:** Tilt turns your Solana portfolio and the wider market into a live 3D risk landscape, and lets you hedge with one swipe.

## Problem

Wallets show a price and a balance. They don't show what matters when you hold long-tail tokens:

- **Quoted value isn't exit value.** A large bag in a thin pool can't be sold for the number on screen.
- **Positions aren't independent.** Five tokens that fall together are one bet, and nothing in a wallet says so.
- **Tokenized stocks trade around the clock.** When the US market is closed, an xStock's onchain price can drift from its reference price.

Risk tools that cover this are built for desktop traders, not for a phone.

## Solution

- **Candle terrain.** Every asset is a live 3D candlestick on a landscape whose height is volatility. Lines join assets that move together. A beam of light marks the three biggest movers. Five time ranges, from 5 minutes to 30 days.
- **Focus mode.** Tap any candle and the camera flies in: its recent candles run back across the terrain, linked assets stay lit with their correlation, and a panel shows volatility, exit cost at $100, $1k and $10k, and your profit or loss. Buy it or hedge it from there.
- **Risk Dial.** In My portfolio, drag from Degen to Defensive and the terrain reshapes live, with the projected volatility. The AI hedge card sits right under it.
- **xStock drift.** Tap the US market pill to see only tokenized stocks, each ringed by how far it trades from CoinGecko's aggregated price. Past 0.5%, Tilt widens that swap's slippage cap and says so before you sign.
- **One-handed.** Drag, zoom buttons, or tilt the phone itself to move the map.
- **Explore without a wallet.** Search Solana tokens and stocks and place any of them on the map.
- **Honest numbers.** Each holding is valued at what it could be sold for, with the largest order its pool can take at 1% impact or less.
- **Hedge cards.** An AI copilot suggests up to three trades from anonymised risk metrics. The server checks and re-prices each one, and the model never builds a transaction.
- **Review, then sign.** Swipe right to see amounts, minimum received, impact, slippage and route. The user approves in their own wallet; Tilt never holds keys or funds.
- **Simulate before you sign.** Any hedge card can be run against mainnet first: expected amounts, price impact, slippage cap, compute units and transaction size, with nothing signed or sent.
- **View any wallet.** Paste an address, or try the demo wallet, for the full terrain, risk metrics and hedge cards, read-only. Judges can try the whole flow without funds.
- **Large exits in slices.** Orders too big for the pool become a TWAP whose slices are each re-quoted and signed.

## How CoinGecko data drives decisions

Tilt doesn't just display CoinGecko data. Each of these numbers changes what the app does:

| CoinGecko data | What Tilt computes | What it decides |
|---|---|---|
| Onchain OHLCV | Volatility, correlation, beta, covariance | Terrain height, which assets are linked, the Risk Dial's weights, and which holdings the copilot trims |
| Pool reserves and volume | Exit value and liquidity health | What a holding counts for, and whether a sale goes out at once or in slices |
| Pool reserves over time | Reserve change in the last hour | The liquidity score, which falls as a pool drains |
| Aggregated price vs pool price | xStock drift | The ring on the map, and a wider slippage cap past 0.5% |
| Token and pool lists | Deepest and cleanest pool per token | Which pool prices and charts each asset |

## CoinGecko endpoints used

All calls go through our backend, which rate-limits and caches them. Purposes and cache times are in `docs/coingecko-endpoints.md`.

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

## Safety

Every swap is re-quoted within 20 seconds of signing, capped on impact (3%) and slippage (3%), simulated, and returned unsigned. No keys ship in the app, and plans and activity are private to the phone that made them. Details are in the README.

## Verification

Swaps and TWAP slices were verified by mainnet transaction simulation: the exact transactions, built from real Jupiter routes, were run with `simulateTransaction` (`sigVerify: false`, `replaceRecentBlockhash: true`). Every simulation in the final run passed.

Anyone can repeat this in the app: tap **Try a demo wallet**, then **Simulate** on a hedge card.

## Tech stack

- **App:** Expo SDK 58, React Native, react-three-fiber and three.js, Reanimated, TanStack Query, Solana Mobile Wallet Adapter
- **Backend:** Node.js, TypeScript, Fastify, SQLite
- **Data and execution:** CoinGecko Pro API (including GeckoTerminal onchain data), Jupiter Swap API, Solana RPC
- **Copilot:** Cerebras-hosted `gpt-oss-120b` with a strict JSON schema

## Links

- APK: https://pitchook.xyz/tilt.apk
- Site: https://pitchook.xyz
- Repo: https://github.com/davieslennox0/tilt _(currently private: make it public or give the judges access)_
- Demo video (1:53, vertical): https://github.com/davieslennox0/tilt/releases/tag/demo-v4
- Contact: davieslennox0@gmail.com
