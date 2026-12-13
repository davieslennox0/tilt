import { CoinGecko } from '../coingecko/client.js'
import { deepestIncluded, tokensMulti } from '../coingecko/onchain.js'
import type { TieredCache } from '../lib/cache.js'
import { STABLE_MINTS } from '../risk/stats.js'
import { loadRegistry } from '../risk/xstock.js'
import { WSOL_MINT } from '../solana/rpc.js'

/** Below this a candle would mostly be noise. */
export const MIN_LISTED_RESERVE_USD = 25_000
const HOURS = 60 * 60_000

export type Listed = { mint: string; symbol: string; name: string; kind: 'xstock' | 'crypto' }
export type ListedAsset = Listed & { priceUsd: number | null; reserveUsd: number; volume24hUsd: number }

type CoinListEntry = { id: string; symbol: string; name: string; platforms: Record<string, string | null> }
type CoinMarket = { id: string; symbol: string; name: string; market_cap: number | null }

/** Dollar and euro tokens barely move, so they have no place on a candle map. */
export const isCashLike = (symbol: string) => /usd|eurc?$/i.test(symbol)

/**
 * Best match first: exact symbol, symbol prefix, name prefix, then anywhere; `popular` mints (in order) win ties.
 * A full mint address also matches.
 */
export function rankMatches(index: Listed[], query: string, limit: number, popular: string[] = []): Listed[] {
  const place = new Map(popular.map((m, i) => [m, i]))
  const tie = (x: Listed) => place.get(x.mint) ?? popular.length
  const q = query.trim().toLowerCase()
  if (!q) return []
  const score = (x: Listed) => {
    if (x.mint === query.trim()) return 0
    const sym = x.symbol.toLowerCase()
    const name = x.name.toLowerCase()
    if (sym === q || sym === `${q}x`) return 1
    // "apple" should find Apple's stock before a joke coin with that ticker
    if (q.length > 2 && x.kind === 'xstock' && name.startsWith(q)) return 1
    if (name === q) return 2
    if (sym.startsWith(q)) return 3
    if (name.startsWith(q)) return 4
    if (name.includes(q) || sym.includes(q)) return 5
    return null
  }
  return index
    .map((x) => ({ x, s: score(x) }))
    .filter((r): r is { x: Listed; s: number } => r.s != null)
    .sort((a, b) => a.s - b.s || tie(a.x) - tie(b.x) || a.x.name.length - b.x.name.length)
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
    const list = await this.cache.wrap('catalog:listed:v2', 24 * HOURS, async () => {
      const coins = await this.cg.raw<CoinListEntry[]>('coinsList', '/coins/list?include_platform=true')
      return coins.flatMap((c): Listed[] => {
        const mint = c.platforms?.solana
        if (!mint || STABLE_MINTS.has(mint) || isCashLike(c.symbol)) return []
        if (mint === WSOL_MINT) return [{ mint, symbol: 'SOL', name: 'Solana', kind: 'crypto' }]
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
    // the browse list only helps the order, so searching still works without it
    const popular = await this.browse().catch(() => [])
    return this.withMarkets(
      rankMatches(
        await this.listed(),
        query,
        30,
        popular.map((x) => x.mint),
      ),
    )
  }

  /** What the list shows before anything is typed: Solana coins by market cap, then xStocks by depth. */
  browse(): Promise<ListedAsset[]> {
    return this.cache.wrap('catalog:browse:v2', HOURS, async () => {
      const [listed, { byMint }, markets] = await Promise.all([
        this.listed(),
        loadRegistry(this.cg, this.cache),
        this.cg.raw<CoinMarket[]>(
          'coinsMarkets',
          '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1',
        ),
      ])
      const rank = new Map(markets.map((m, i) => [m.id, i]))
      const place = (x: Listed) => (x.mint === WSOL_MINT ? -1 : rank.get(byMint[x.mint])!)
      const crypto = listed
        .filter((x) => x.kind === 'crypto' && (x.mint === WSOL_MINT || rank.has(byMint[x.mint])))
        .sort((a, b) => place(a) - place(b))
      const stocks = await this.withMarkets(listed.filter((x) => x.kind === 'xstock'))
      return [...(await this.withMarkets(crypto)), ...stocks.sort((a, b) => b.reserveUsd - a.reserveUsd)]
    })
  }
}
