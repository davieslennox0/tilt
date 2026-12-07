import type { FastifyInstance } from 'fastify'
import { CoinGecko, CoinGeckoError } from '../coingecko/client.js'
import { CgToken, deepestIncluded, deepestPool, PoolSummary, tokenPrices, tokensMulti } from '../coingecko/onchain.js'
import { isPubkey, RawHolding, SolanaRpc } from '../solana/rpc.js'

/** Only this many holdings (by value) get a full /pools lookup; the terrain shows at most 25 nodes. */
export const POOL_LOOKUP_TOP_N = 25
export const POOL_LOOKUP_MIN_USD = 1

export type Holding = {
  mint: string
  program: RawHolding['program']
  symbol: string
  name: string
  image: string | null
  decimals: number
  amount: number
  priceUsd: number
  /** amount × price, as CoinGecko quotes it */
  valueUsd: number
  /** valueUsd capped at half the deepest pool's reserve: what could plausibly be exited. Totals and weights use this. */
  liquidValueUsd: number
  illiquid: boolean
  weight: number
  cgCoinId: string | null
  dark: boolean
  warning: string | null
  pool: PoolSummary | null
}

export type ScanResult = {
  owner: string
  scannedAt: string
  /** sum of liquidValueUsd */
  totalUsd: number
  /** sum of valueUsd at quoted prices, before the liquidity cap */
  quotedTotalUsd: number
  counts: { holdings: number; priced: number; dark: number; illiquid: number }
  holdings: Holding[]
}

export function buildHoldings(
  raw: RawHolding[],
  meta: Map<string, CgToken>,
  prices: Map<string, number>,
  pools: Map<string, PoolSummary | null>,
): Holding[] {
  const rows = raw.map<Holding>((h) => {
    const t = meta.get(h.mint)?.attributes
    const fallback = t?.price_usd != null ? Number(t.price_usd) : NaN
    const price = prices.get(h.mint) ?? (Number.isFinite(fallback) ? fallback : undefined)
    const dark = !t || price === undefined
    const priceUsd = dark ? 0 : price!
    return {
      mint: h.mint,
      program: h.program,
      symbol: t?.symbol ?? (h.program === 'native' ? 'SOL' : h.mint.slice(0, 4) + '…'),
      name: t?.name ?? 'Unknown token',
      image: t?.image_url && t.image_url !== 'missing.png' ? t.image_url : null,
      decimals: h.decimals,
      amount: h.uiAmount,
      priceUsd,
      valueUsd: h.uiAmount * priceUsd,
      liquidValueUsd: 0,
      illiquid: false,
      weight: 0,
      cgCoinId: t?.coingecko_coin_id ?? null,
      dark,
      warning: !t
        ? 'Not indexed by CoinGecko onchain: priced at $0'
        : dark
          ? 'No USD price available: priced at $0'
          : null,
      pool: pools.get(h.mint) ?? null,
    }
  })
  for (const r of rows) {
    const cap = r.pool ? r.pool.reserveUsd / 2 : 0
    r.illiquid = !r.dark && r.valueUsd > cap
    r.liquidValueUsd = Math.min(r.valueUsd, cap)
    if (r.illiquid && !r.warning)
      r.warning = r.pool
        ? `Position ($${Math.round(r.valueUsd)}) exceeds half its deepest pool ($${Math.round(r.pool.reserveUsd)}): valued at $${Math.round(cap)}`
        : 'No pool found: valued at $0'
  }
  const total = rows.reduce((s, r) => s + r.liquidValueUsd, 0)
  for (const r of rows) r.weight = total > 0 ? r.liquidValueUsd / total : 0
  return rows.sort((a, b) => b.liquidValueUsd - a.liquidValueUsd || b.valueUsd - a.valueUsd || Number(a.dark) - Number(b.dark))
}

export async function scanWallet(owner: string, rpc: SolanaRpc, cg: CoinGecko): Promise<ScanResult> {
  const raw = await rpc.holdings(owner)
  const mints = raw.map((h) => h.mint)
  const [{ tokens: meta, pools: included }, prices] = await Promise.all([tokensMulti(cg, mints), tokenPrices(cg, mints)])

  // Cheap pass: deepest of the top_pools that tokens/multi already returned.
  const pools = new Map<string, PoolSummary | null>()
  for (const [m, t] of meta) pools.set(m, deepestIncluded(t, included))

  // Full /pools lookup only for positions that matter.
  const byValue = raw
    .map((h) => ({ m: h.mint, v: h.uiAmount * (prices.get(h.mint) ?? 0) }))
    .filter((x) => meta.has(x.m) && x.v >= POOL_LOOKUP_MIN_USD)
    .sort((a, b) => b.v - a.v)
    .slice(0, POOL_LOOKUP_TOP_N)
  await Promise.all(
    byValue.map(async ({ m }) => {
      const p = await deepestPool(cg, m)
      if (p) pools.set(m, p)
    }),
  )

  const holdings = buildHoldings(raw, meta, prices, pools)
  const dark = holdings.filter((h) => h.dark).length
  return {
    owner,
    scannedAt: new Date().toISOString(),
    totalUsd: holdings.reduce((s, h) => s + h.liquidValueUsd, 0),
    quotedTotalUsd: holdings.reduce((s, h) => s + h.valueUsd, 0),
    counts: { holdings: holdings.length, priced: holdings.length - dark, dark, illiquid: holdings.filter((h) => h.illiquid).length },
    holdings,
  }
}

export function walletRoutes(app: FastifyInstance, deps: { rpc: SolanaRpc; cg: CoinGecko }) {
  app.get<{ Params: { pubkey: string } }>('/wallet/:pubkey/scan', async (req, reply) => {
    const { pubkey } = req.params
    if (!isPubkey(pubkey)) return reply.code(400).send({ error: 'invalid_pubkey' })
    try {
      return await scanWallet(pubkey, deps.rpc, deps.cg)
    } catch (e) {
      if (e instanceof CoinGeckoError) {
        req.log.error({ endpoint: e.endpoint, status: e.status, gated: e.gated }, e.message)
        return reply.code(502).send({ error: e.gated ? 'coingecko_gated' : 'coingecko_error', endpoint: e.endpoint, status: e.status })
      }
      req.log.error(e)
      return reply.code(502).send({ error: 'upstream_error', message: (e as Error).message })
    }
  })
}
