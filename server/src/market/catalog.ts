import { CoinGecko } from '../coingecko/client.js'
import { deepestIncluded, tokensMulti } from '../coingecko/onchain.js'
import type { TieredCache } from '../lib/cache.js'
import { STABLE_MINTS } from '../risk/stats.js'
import { loadRegistry } from '../risk/xstock.js'

/** Below this a candle would mostly be noise. */
export const MIN_LISTED_RESERVE_USD = 25_000
const HOURS = 60 * 60_000

export type Listed = { mint: string; symbol: string; name: string; kind: 'xstock' | 'crypto' }
export type ListedAsset = Listed & { priceUsd: number | null; reserveUsd: number; volume24hUsd: number }

type CoinListEntry = { id: string; symbol: string; name: string; platforms: Record<string, string | null> }
type CoinMarket = { id: string; symbol: string; name: string; market_cap: number | null }

/** Best match first: exact symbol, symbol prefix, name prefix, then anywhere. A full mint address also matches. */
export function rankMatches(index: Listed[], query: string, limit: number): Listed[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const score = (x: Listed) => {
    if (x.mint === query.trim()) return 0
    const sym = x.symbol.toLowerCase()
    const name = x.name.toLowerCase()
    if (sym === q || sym === `${q}x`) return 1
    if (name === q) return 2
    if (sym.startsWith(q)) return 3
    if (name.startsWith(q)) return 4
    if (name.includes(q) || sym.includes(q)) return 5
    return null
  }
  return index
    .map((x) => ({ x, s: score(x) }))
    .filter((r): r is { x: Listed; s: number } => r.s != null)
    .sort((a, b) => a.s - b.s || a.x.name.length - b.x.name.length)
    .slice(0, limit)
    .map((r) => r.x)
}

export class Catalog {
  private index: { at: number; list: Listed[] } | null = null

  constructor(
    private readonly cg: CoinGecko,
    private readonly cache: TieredCache,
  ) {}

  /** Every CoinGecko-listed coin with a Solana mint. Kept parsed in memory: it is searched on each keystroke. */
  async listed(): Promise<Listed[]> {
    if (this.index && Date.now() - this.index.at < 6 * HOURS) return this.index.list
    const list = await this.cache.wrap('catalog:listed:v1', 24 * HOURS, async () => {
      const coins = await this.cg.raw<CoinListEntry[]>('coinsList', '/coins/list?include_platform=true')
      return coins.flatMap((c): Listed[] => {
        const mint = c.platforms?.solana
        if (!mint || STABLE_MINTS.has(mint)) return []
        const xstock = c.id.endsWith('-xstock')
        const symbol = xstock ? c.symbol.toUpperCase().replace(/X$/, 'x') : c.symbol.toUpperCase()
        return [{ mint, symbol, name: c.name, kind: xstock ? 'xstock' : 'crypto' }]
      })
    })
    this.index = { at: Date.now(), list }
    return list
  }

  async get(mint: string): Promise<Listed | undefined> {
    return (await this.listed()).find((x) => x.mint === mint)
  }

  /** Adds price and depth, dropping tokens with no pool worth charting. Keeps the incoming order. */
  private async withMarkets(list: Listed[]): Promise<ListedAsset[]> {
    const { tokens, pools } = await tokensMulti(
      this.cg,
      list.map((x) => x.mint),
    )
    return list.flatMap((x) => {
      const t = tokens.get(x.mint)
      const pool = t && deepestIncluded(t, pools)
      if (!pool || pool.reserveUsd < MIN_LISTED_RESERVE_USD) return []
      return [{ ...x, priceUsd: pool.priceUsd, reserveUsd: pool.reserveUsd, volume24hUsd: pool.volume24hUsd }]
    })
  }

  async search(query: string): Promise<ListedAsset[]> {
    return this.withMarkets(rankMatches(await this.listed(), query, 30))
  }

  /** What the list shows before anything is typed: Solana coins by market cap, then xStocks by depth. */
  browse(): Promise<ListedAsset[]> {
    return this.cache.wrap('catalog:browse:v1', HOURS, async () => {
      const [listed, { byMint }, markets] = await Promise.all([
        this.listed(),
        loadRegistry(this.cg, this.cache),
        this.cg.raw<CoinMarket[]>(
          'coinsMarkets',
          '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1',
        ),
      ])
      const rank = new Map(markets.map((m, i) => [m.id, i]))
      const crypto = listed
        .filter((x) => x.kind === 'crypto' && rank.has(byMint[x.mint]))
        .sort((a, b) => rank.get(byMint[a.mint])! - rank.get(byMint[b.mint])!)
      const stocks = await this.withMarkets(listed.filter((x) => x.kind === 'xstock'))
      return [...(await this.withMarkets(crypto)), ...stocks.sort((a, b) => b.reserveUsd - a.reserveUsd)]
    })
  }
}
