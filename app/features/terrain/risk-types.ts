// Mirrors server/src/routes/risk.ts (RiskResult). Keep in sync.
import type { Pool } from '@/features/scan/scan-types'

export type Timeframe = '5m' | '1h' | '24h' | '7d' | '30d'
export const TIMEFRAMES: Timeframe[] = ['5m', '1h', '24h', '7d', '30d']

export type SafeMax = { usd: number; units: number; source: 'jupiter' | 'cpmm' | 'pending'; quotes: number }

/** Mirrors server/src/market/candle.ts: one candle for the whole timeframe window. */
export type Candle = { o: number; h: number; l: number; c: number; bars: number; rollsAt: number }

/** One bar of the focus mode history row (server/src/routes/asset.ts). */
export type Bar = { t: number; o: number; h: number; l: number; c: number }

export type AssetRisk = {
  candle?: Candle | null
  mint: string
  symbol: string
  weight: number
  exitUsd: number
  quotedUsd: number
  vol: number | null
  volAnn: number | null
  momentum: number | null
  observed: number
  lowConfidence: boolean
  pulse?: { priceChange5m: number | null; reserveChange5m: number | null }
  liquidity: {
    score: number
    components: { impact: number | null; depth: number | null; cliff: number | null; velocity: number | null }
    impact: number | null
    impactSource: 'jupiter' | 'cpmm'
    reserveUsd: number
    reserveChange: { '5m': number | null; '1h': number | null; '24h': number | null; '7d': number | null }
    safeMax: SafeMax
  }
  pool: Pool | null
}

/** Mirrors server/src/routes/market.ts. `weight` is the share of pool depth, not of a portfolio. */
export type MarketAsset = Omit<AssetRisk, 'exitUsd' | 'quotedUsd'> & {
  kind: 'xstock' | 'crypto'
  priceUsd: number | null
  change: number | null
}

export type MarketResult = Pick<
  RiskResult,
  'stale' | 'tf' | 'label' | 'barSeconds' | 'samples' | 'computedAt' | 'matrix' | 'xstocks' | 'marketClosed'
> & { referenceUsd: number; assets: MarketAsset[] }

export type Drift = {
  mint: string
  symbol: string
  coinId: string
  dexPriceUsd: number | null
  cgPriceUsd: number | null
  drift: number | null
  flagged: boolean
  marketClosed: boolean
}

export type RiskResult = {
  /** an older answer, served because the data source is down; `computedAt` says how old */
  stale?: boolean
  owner: string
  tf: Timeframe
  label: string
  barSeconds: number
  samples: number
  computedAt: string
  totals: { quotedUsd: number; exitUsd: number }
  dust: { count: number; dark: number; quotedUsd: number; exitUsd: number }
  other: { count: number; exitUsd: number; weight: number }
  assets: AssetRisk[]
  benchmarks: { id: string; mint: string; vol: number | null; volAnn: number | null; observed: number }[]
  matrix: {
    ids: string[]
    rho: (number | null)[][]
    cov: (number | null)[][]
    n: number[][]
    minConfidentSamples: number
  }
  portfolio: {
    betaToSol: number | null
    betaSamples: number
    vol: number | null
    volAnn: number | null
    hhi: number
    effectiveN: number
  }
  xstocks: Drift[]
  marketClosed: boolean
}
