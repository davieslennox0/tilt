import { CoinGecko } from '../coingecko/client.js'
import { TieredCache } from '../lib/cache.js'

export const DRIFT_THRESHOLD = 0.005

type CoinListEntry = { id: string; symbol: string; name: string; platforms: Record<string, string | null> }

export type Registry = {
  /** solana mint → coingecko coin id, for every coin with a Solana mint */
  byMint: Record<string, string>
  /** mints of xStocks (coin id ends in "-xstock") */
  xstocks: Record<string, { id: string; symbol: string }>
}

/** Built from /coins/list?include_platform=true once a day; only the derived map is cached (~70 KB vs 3.8 MB raw). */
export function loadRegistry(cg: CoinGecko, cache: TieredCache): Promise<Registry> {
  return cache.wrap('registry:solana:v1', 24 * 60 * 60_000, async () => {
    const list = await cg.raw<CoinListEntry[]>('coinsList', '/coins/list?include_platform=true')
    const byMint: Registry['byMint'] = {}
    const xstocks: Registry['xstocks'] = {}
    for (const c of list) {
      const mint = c.platforms?.solana
      if (!mint) continue
      byMint[mint] = c.id
      if (c.id.endsWith('-xstock')) xstocks[mint] = { id: c.id, symbol: c.symbol.toUpperCase().replace(/X$/, 'x') }
    }
    return { byMint, xstocks }
  })
}

const NYSE_HOLIDAYS = new Set([
  ...['2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31'],
  ...['2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24'],
])

/**
 * US equity regular session: Mon–Fri 09:30–16:00 America/New_York minus full-day NYSE holidays (early closes ignored).
 * Uses the real New York offset, so it is 13:30–20:00 UTC in summer (EDT) and
 * 14:30–21:00 UTC in winter (EST).
 */
export function usMarketOpen(at: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const wd = get('weekday')
  if (wd === 'Sat' || wd === 'Sun') return false
  if (NYSE_HOLIDAYS.has(`${get('year')}-${get('month')}-${get('day')}`)) return false
  const mins = Number(get('hour')) * 60 + Number(get('minute'))
  return mins >= 9 * 60 + 30 && mins < 16 * 60
}

export type Drift = {
  mint: string
  symbol: string
  coinId: string
  dexPriceUsd: number | null
  cgPriceUsd: number | null
  /** dex / aggregated − 1 */
  drift: number | null
  flagged: boolean
  marketClosed: boolean
  cgUpdatedAt: number | null
}

export function computeDrift(
  x: { mint: string; symbol: string; coinId: string; dexPriceUsd: number | null },
  cg: { usd?: number; last_updated_at?: number } | undefined,
  marketClosed: boolean,
): Drift {
  const cgPrice = cg?.usd ?? null
  const drift = x.dexPriceUsd != null && cgPrice ? x.dexPriceUsd / cgPrice - 1 : null
  return {
    ...x,
    cgPriceUsd: cgPrice,
    drift,
    flagged: drift != null && Math.abs(drift) > DRIFT_THRESHOLD,
    marketClosed,
    cgUpdatedAt: cg?.last_updated_at ?? null,
  }
}

type SimplePriceResp = Record<string, { usd?: number; last_updated_at?: number }>

export async function simplePrices(cg: CoinGecko, ids: string[]): Promise<SimplePriceResp> {
  if (!ids.length) return {}
  const sorted = [...new Set(ids)].sort()
  const out: SimplePriceResp = {}
  for (let i = 0; i < sorted.length; i += 100) {
    const batch = sorted.slice(i, i + 100)
    Object.assign(
      out,
      await cg.get<SimplePriceResp>(
        'simplePrice',
        `/simple/price?ids=${batch.join(',')}&vs_currencies=usd&include_last_updated_at=true`,
      ),
    )
  }
  return out
}
