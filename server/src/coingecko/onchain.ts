import { CoinGecko, CoinGeckoError } from './client.js'
import { MULTI_BATCH } from './endpoints.js'
import { STABLE_MINTS } from '../risk/stats.js'

// --- Response shapes (only the fields we use) ---------------------------------

type JsonApiRef = { id: string; type: string }

export type CgToken = {
  id: string
  type: 'token'
  attributes: {
    address: string
    name: string | null
    symbol: string | null
    decimals: number | null
    image_url: string | null
    coingecko_coin_id: string | null
    price_usd: string | null
    total_reserve_in_usd: string | null
    volume_usd?: { h24?: string | null }
    market_cap_usd: string | null
    fdv_usd: string | null
  }
  relationships?: { top_pools?: { data: JsonApiRef[] } }
}

export type CgPool = {
  id: string
  type: 'pool'
  attributes: {
    address: string
    name: string
    reserve_in_usd: string | null
    base_token_price_usd: string | null
    quote_token_price_usd: string | null
    volume_usd?: { h24?: string | null; h1?: string | null }
    pool_created_at?: string | null
  }
  relationships?: {
    base_token?: { data: JsonApiRef }
    quote_token?: { data: JsonApiRef }
    dex?: { data: JsonApiRef }
  }
}

type MultiResp = { data: CgToken[]; included?: CgPool[] }
type PoolsResp = { data: CgPool[] }
type PriceResp = { data: { attributes: { token_prices: Record<string, string | null> } } }

export type PoolSummary = {
  address: string
  name: string
  dex: string | null
  reserveUsd: number
  volume24hUsd: number
  baseIsToken: boolean
  /** this pool's USD price for the held token (base or quote side) */
  priceUsd: number | null
  url: string
  /** where bars come from: a busy dollar-quoted pool when there is one, else the same pool */
  chartAddress: string
}

/** A dollar-quoted pool charts the token if it has at least this share of the deepest pool's reserve and volume. */
const CHART_MIN_SHARE = 0.2

const num = (s: string | null | undefined) => (s == null ? 0 : Number(s) || 0)
const chunk = <T>(xs: T[], n: number) =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

// --- Calls --------------------------------------------------------------------

/** Batch token metadata. Returns a map keyed by mint; absent mints are not indexed ("dark"). */
export async function tokensMulti(
  cg: CoinGecko,
  mints: string[],
): Promise<{ tokens: Map<string, CgToken>; pools: Map<string, CgPool> }> {
  const out = new Map<string, CgToken>()
  const pools = new Map<string, CgPool>()
  await Promise.all(
    chunk(mints, MULTI_BATCH).map(async (batch) => {
      try {
        const r = await cg.get<MultiResp>(
          'tokensMulti',
          `/onchain/networks/solana/tokens/multi/${batch.join(',')}?include=top_pools`,
        )
        for (const t of r.data ?? []) out.set(t.attributes.address, t)
        for (const p of r.included ?? []) if (p.type === 'pool') pools.set(p.id, p)
      } catch (e) {
        // 404 => none of the batch is indexed; leave them dark.
        if (!(e instanceof CoinGeckoError && e.status === 404)) throw e
      }
    }),
  )
  return { tokens: out, pools }
}

/** Batch USD prices. Lookup is case-insensitive defensively: keys come back as CoinGecko stores them. */
export async function tokenPrices(cg: CoinGecko, mints: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  await Promise.all(
    chunk(mints, MULTI_BATCH).map(async (batch) => {
      try {
        const r = await cg.get<PriceResp>(
          'tokenPrice',
          `/onchain/simple/networks/solana/token_price/${batch.join(',')}`,
        )
        const prices = r.data?.attributes?.token_prices ?? {}
        const lower = new Map(Object.entries(prices).map(([k, v]) => [k.toLowerCase(), v]))
        for (const m of batch) {
          const v = prices[m] ?? lower.get(m.toLowerCase())
          if (v != null && Number.isFinite(Number(v))) out.set(m, Number(v))
        }
      } catch (e) {
        if (!(e instanceof CoinGeckoError && e.status === 404)) throw e
      }
    }),
  )
  return out
}

/** Deepest pool for a mint, by reserve_in_usd. null if no pools are indexed. */
export async function deepestPool(cg: CoinGecko, mint: string): Promise<PoolSummary | null> {
  let r: PoolsResp
  try {
    r = await cg.get<PoolsResp>('tokenPools', `/onchain/networks/solana/tokens/${mint}/pools`)
  } catch (e) {
    if (e instanceof CoinGeckoError && e.status === 404) return null
    throw e
  }
  return pickDeepest(r.data ?? [], mint)
}

/**
 * Deepest pool by reserve_in_usd, preferring pools where `mint` is the base token.
 * Without that preference, a junk pool quoted in SOL (e.g. "XYZ / SOL" with a
 * misreported reserve) can win for SOL itself.
 */
export function pickDeepest(pools: CgPool[], mint: string): PoolSummary | null {
  const isBase = (p: CgPool) => p.relationships?.base_token?.data.id === `solana_${mint}`
  const based = pools.filter(isBase)
  const candidates = based.length ? based : pools
  let best: CgPool | null = null
  for (const p of candidates)
    if (!best || num(p.attributes.reserve_in_usd) > num(best.attributes.reserve_in_usd)) best = p
  if (!best) return null
  const a = best.attributes
  return {
    address: a.address,
    name: a.name,
    dex: best.relationships?.dex?.data.id ?? null,
    reserveUsd: num(a.reserve_in_usd),
    volume24hUsd: num(a.volume_usd?.h24),
    baseIsToken: isBase(best),
    priceUsd: isBase(best)
      ? a.base_token_price_usd != null
        ? num(a.base_token_price_usd)
        : null
      : best.relationships?.quote_token?.data.id === `solana_${mint}` && a.quote_token_price_usd != null
        ? num(a.quote_token_price_usd)
        : null,
    url: `https://www.geckoterminal.com/solana/pools/${a.address}`,
    chartAddress: chartPool(candidates, best).attributes.address,
  }
}

/**
 * A pool quoted in SOL or another volatile token gets its dollar bars by conversion, and a conversion that is out by
 * a minute shows up as a ~1% spike and back. Dollar-quoted pools don't have that noise.
 */
function chartPool(candidates: CgPool[], deepest: CgPool): CgPool {
  const quotedInUsd = (p: CgPool) =>
    STABLE_MINTS.has((p.relationships?.quote_token?.data.id ?? '').replace(/^solana_/, ''))
  if (quotedInUsd(deepest)) return deepest
  const a = deepest.attributes
  const ok = candidates.filter(
    (p) =>
      quotedInUsd(p) &&
      num(p.attributes.reserve_in_usd) >= CHART_MIN_SHARE * num(a.reserve_in_usd) &&
      num(p.attributes.volume_usd?.h24) >= CHART_MIN_SHARE * num(a.volume_usd?.h24),
  )
  return ok.sort((x, y) => num(y.attributes.reserve_in_usd) - num(x.attributes.reserve_in_usd))[0] ?? deepest
}

/** Deepest of the top_pools CoinGecko already included in a tokens/multi response (no extra calls). */
export function deepestIncluded(token: CgToken, included: Map<string, CgPool>): PoolSummary | null {
  const pools = (token.relationships?.top_pools?.data ?? [])
    .map((r) => included.get(r.id))
    .filter((p): p is CgPool => !!p)
  return pickDeepest(pools, token.attributes.address)
}
