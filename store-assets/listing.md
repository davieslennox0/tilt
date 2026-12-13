# Tilt: Solana dApp Store listing (v1.0.0)

**App name:** Tilt
**Publisher:** Syketex Technologies
**Package:** com.syketex.tilt · versionName 1.0.0 · versionCode 1
**Category:** Finance
**Website:** https://pitchook.xyz · **Terms:** https://pitchook.xyz/terms · **Privacy:** https://pitchook.xyz/privacy
**Assets:** `icon-512.png` (512×512, no alpha), `banner-1200x600.png`, `screenshots/*.png` (from `capture-screenshots.sh`)

## Short description (≤ 80 chars)

Your Solana portfolio as 3D risk terrain. Spot hidden risk, swipe to hedge.

<!-- 75 characters -->

## Long description

Tilt shows you the risk you're actually holding.

Connect your wallet and Tilt scans every token in it: majors, long-tail micro-caps, and tokenized stocks (xStocks), including Token-2022 assets. It pulls market and onchain DEX data and turns your portfolio into a 3D risk terrain you control with one thumb.

• Risk terrain: each holding is a node. Height is volatility, size is weight, colour is liquidity health, and glowing tethers connect tokens that move together. Switch between 5m, 1h, 24h, 7d and 30d.
• Exit value, not just price: every position is valued at what you could actually sell it for, based on pool depth and live Jupiter quotes. Thin pools and spam airdrops stop inflating your balance.
• Correlation and concentration: see correlations against BTC and SOL, your portfolio's beta to SOL, and a concentration score.
• Liquidity health: a 0–100 score per position, the largest order you can make with under 1% price impact, and alerts when a pool's liquidity drops sharply.
• xStock drift: Tilt compares tokenized-stock pool prices with the aggregated market price and flags drift, including outside US market hours.
• Defensive slider: drag from Degen to Defensive and watch the terrain flatten as projected volatility falls, with haptic feedback as you cross risk zones.
• Hedge cards: an AI copilot suggests one to three concrete hedges with estimated price impact and volatility reduction. Swipe right to review, swipe left to dismiss.
• Smart execution: normal exits go through Jupiter in a single wallet prompt. Exits too large for the pool are split into a time-weighted (TWAP) order with progress tracking.

Non-custodial: Tilt never holds your funds or keys. You review and sign every transaction in your own wallet through Mobile Wallet Adapter. No account, no KYC.

Tilt provides information, not financial advice. Digital assets are volatile; check every transaction before signing.

## What's New in 1.0.0

First release of Tilt for Solana Seeker:
• 3D risk terrain across 5m, 1h, 24h, 7d and 30d
• Liquidation-adjusted exit values and liquidity health for every token
• Correlation matrix, SOL beta and concentration score
• xStock drift detection with market-hours awareness
• AI hedge cards with one-swipe execution through Jupiter, including TWAP for thin pools
• Push alerts for liquidity drops and xStock drift
