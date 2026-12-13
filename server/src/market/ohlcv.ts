import { CoinGecko, CoinGeckoError } from '../coingecko/client.js'
import type { Bar } from '../risk/stats.js'

export const TIMEFRAMES = {
  // "5m pulse": correlation/vol run on the trailing 60×1m bars (5 points alone are noise);
  // the 5m view additionally reports raw 5-minute price and liquidity change.
  '5m': { unit: 'minute', aggregate: 1, limit: 60, label: '5m pulse' },
  '1h': { unit: 'minute', aggregate: 1, limit: 60, label: '1h' },
  '24h': { unit: 'minute', aggregate: 15, limit: 96, label: '24h' },
  '7d': { unit: 'hour', aggregate: 1, limit: 168, label: '7d' },
  '30d': { unit: 'hour', aggregate: 4, limit: 180, label: '30d' },
} as const

export type Timeframe = keyof typeof TIMEFRAMES
export const isTimeframe = (s: string): s is Timeframe => s in TIMEFRAMES

export function barSeconds(tf: Timeframe): number {
  const t = TIMEFRAMES[tf]
  return (t.unit === 'minute' ? 60 : 3600) * t.aggregate
}

type OhlcvResp = { data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } } }

/**
 * Bars for `mint` priced in USD from `pool`, ascending by time.
 * `token=<mint>` makes CoinGecko return the held token's price whether it is
 * the pool's base or quote token. Unindexed pool → [] (asset drops out of the matrix).
 */
export async function fetchBars(cg: CoinGecko, pool: string, mint: string, tf: Timeframe): Promise<Bar[]> {
  const t = TIMEFRAMES[tf]
  const path =
    `/onchain/networks/solana/pools/${pool}/ohlcv/${t.unit}` +
    `?aggregate=${t.aggregate}&limit=${t.limit}&currency=usd&token=${mint}`
  try {
    const r = await cg.get<OhlcvResp>(t.unit === 'minute' ? 'ohlcvMinute' : 'ohlcvHour', path)
    return (r.data?.attributes?.ohlcv_list ?? [])
      .map(([ts, o, h, l, c, v]) => ({ t: ts, o, h, l, c, v }))
      .filter((b) => b.c > 0)
      .sort((a, b) => a.t - b.t)
  } catch (e) {
    if (e instanceof CoinGeckoError && (e.status === 404 || e.status === 400)) return []
    throw e
  }
}
