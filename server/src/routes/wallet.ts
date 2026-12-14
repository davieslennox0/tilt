import type { FastifyInstance } from 'fastify'
import { CoinGecko, CoinGeckoError } from '../coingecko/client.js'
import { CgToken, deepestIncluded, deepestPool, PoolSummary, tokenPrices, tokensMulti } from '../coingecko/onchain.js'
import { isPubkey, RawHolding, SolanaRpc } from '../solana/rpc.js'
import { cpmmExitUsd, isDust, isIlliquid } from '../portfolio/valuation.js'
import type { Jupiter } from '../jupiter/client.js'
import type { ReserveHistory } from '../store/reserves.js'
import type { TieredCache } from '../lib/cache.js'
import { lastGood } from '../lib/last-good.js'

/** Top holdings by quoted value that get a live Jupiter exit quote instead of the CPMM estimate. */
export const JUPITER_EXIT_TOP_N = 10
export const JUPITER_EXIT_BUDGET_MS = 6_000

export type ScanDeps = { rpc: SolanaRpc; cg: CoinGecko; jup?: Jupiter; reserves?: ReserveHistory }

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
  /** raw base units (string to keep precision) */
  rawAmount: string
  priceUsd: number
  /** V = amount × price, as CoinGecko quotes it */
  quotedUsd: number
  /** liquidation-adjusted value: CPMM estimate against the deepest pool, or a live Jupiter quote. Weights and terrain use this. */
  exitUsd: number
  exitSource: 'cpmm' | 'jupiter' | 'none'
  /** |price impact| of the Jupiter full-exit quote, when exitSource is jupiter */
  exitImpact?: number
  /** exitUsd < 0.9 × quotedUsd */
  illiquid: boolean
  /** dark, exitUsd < $1, or deepest reserve < $5k: grouped into "Other / dust" */
  dust: boolean
  /** share of the non-dust portfolio by exitUsd */
  weight: number
  cgCoinId: string | null
  dark: boolean
  warning: string | null
  pool: PoolSummary | null
}

export type ScanResult = {
  owner: string
  scannedAt: string
  /** non-dust holdings only */
  totals: { quotedUsd: number; exitUsd: number }
  /** "Other / dust" bucket: not listed, not in correlation or terrain */
  dust: { count: number; dark: number; quotedUsd: number; exitUsd: number }
  counts: { holdings: number; illiquid: number }
  /** non-dust holdings, sorted by exitUsd desc */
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
      rawAmount: h.raw,
      priceUsd,
      quotedUsd: h.uiAmount * priceUsd,
      exitUsd: 0,
      exitSource: 'none',
      illiquid: false,
      dust: false,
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
    if (r.pool && !r.dark) {
      r.exitUsd = cpmmExitUsd(r.quotedUsd, r.pool.reserveUsd)
      r.exitSource = 'cpmm'
    }
    finalize(r)
  }
  return reweigh(rows)
}

/** Recompute flags after exitUsd changes (CPMM or Jupiter). */
export function finalize(r: Holding) {
  r.illiquid = !r.dark && isIlliquid(r.quotedUsd, r.exitUsd)
  r.dust = isDust({ dark: r.dark, exitUsd: r.exitUsd, reserveUsd: r.pool?.reserveUsd ?? null })
  if (r.dark) return
  r.warning = r.illiquid
    ? r.pool
      ? `Selling it all would return ~$${Math.round(r.exitUsd)} of $${Math.round(r.quotedUsd)} quoted`
      : 'No pool found: exit value $0'
    : null
}

/** Weights over the non-dust portfolio by exitUsd; sorts by exitUsd desc. */
export function reweigh(rows: Holding[]): Holding[] {
  const total = rows.reduce((s, r) => s + (r.dust ? 0 : r.exitUsd), 0)
  for (const r of rows) r.weight = !r.dust && total > 0 ? r.exitUsd / total : 0
  return rows.sort((a, b) => b.exitUsd - a.exitUsd || b.quotedUsd - a.quotedUsd || Number(a.dark) - Number(b.dark))
}

export function summarize(owner: string, all: Holding[]): ScanResult {
  const core = all.filter((h) => !h.dust)
  const dust = all.filter((h) => h.dust)
  const sum = (xs: Holding[], k: 'quotedUsd' | 'exitUsd') => xs.reduce((s, h) => s + h[k], 0)
  return {
    owner,
    scannedAt: new Date().toISOString(),
    totals: { quotedUsd: sum(core, 'quotedUsd'), exitUsd: sum(core, 'exitUsd') },
    dust: {
      count: dust.length,
      dark: dust.filter((h) => h.dark).length,
      quotedUsd: sum(dust, 'quotedUsd'),
      exitUsd: sum(dust, 'exitUsd'),
    },
    counts: { holdings: core.length, illiquid: core.filter((h) => h.illiquid).length },
    holdings: core,
  }
}

export async function scanWallet(owner: string, deps: ScanDeps): Promise<ScanResult> {
  const { rpc, cg } = deps
  const raw = await rpc.holdings(owner)
  const mints = raw.map((h) => h.mint)
  const [{ tokens: meta, pools: included }, prices] = await Promise.all([
    tokensMulti(cg, mints),
    tokenPrices(cg, mints),
  ])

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

  const rows = buildHoldings(raw, meta, prices, pools)
  for (const r of rows) if (r.pool) deps.reserves?.record(r.pool.address, r.pool.reserveUsd)
  if (deps.jup) await applyJupiterExits(rows, deps.jup)
  return summarize(owner, rows)
}

/**
 * Replace the CPMM exit estimate with a live Jupiter quote (sell 100% → USDC) for the
 * top holdings by quoted value. Quotes that miss the time budget keep running and
 * land in the 60 s cache for the next request. SOL sells native-SOL balance as wSOL.
 */
export async function applyJupiterExits(rows: Holding[], jup: Jupiter, budgetMs = JUPITER_EXIT_BUDGET_MS) {
  const top = rows
    .filter((r) => !r.dark && r.pool && r.quotedUsd > 0 && r.mint !== USDC)
    .sort((a, b) => b.quotedUsd - a.quotedUsd)
    .slice(0, JUPITER_EXIT_TOP_N)
  const timeout = new Promise<'timeout'>((res) => setTimeout(() => res('timeout'), budgetMs).unref())
  await Promise.all(
    top.map(async (r) => {
      const q = await Promise.race([jup.quote(r.mint, BigInt(r.rawAmount)).catch(() => null), timeout])
      if (q && q !== 'timeout') {
        r.exitUsd = Math.min(q.outUsd, r.quotedUsd * 1.02)
        r.exitSource = 'jupiter'
        r.exitImpact = q.impact
        finalize(r)
      }
    }),
  )
  for (const r of rows)
    if (r.mint === USDC && !r.dark) ((r.exitUsd = r.quotedUsd), (r.exitSource = 'jupiter'), finalize(r))
  reweigh(rows)
}

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

export function walletRoutes(app: FastifyInstance, deps: ScanDeps & { cache: TieredCache }) {
  app.get<{ Params: { pubkey: string } }>('/wallet/:pubkey/scan', async (req, reply) => {
    const { pubkey } = req.params
    if (!isPubkey(pubkey)) return reply.code(400).send({ error: 'invalid_pubkey' })
    try {
      return await lastGood(deps.cache, `scan:${pubkey}`, () => scanWallet(pubkey, deps))
    } catch (e) {
      if (e instanceof CoinGeckoError) {
        req.log.error({ endpoint: e.endpoint, status: e.status, gated: e.gated }, e.message)
        return reply
          .code(502)
          .send({ error: e.gated ? 'coingecko_gated' : 'coingecko_error', endpoint: e.endpoint, status: e.status })
      }
      req.log.error(e)
      return reply.code(502).send({ error: 'upstream_error' })
    }
  })
}
