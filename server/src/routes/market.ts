import type { FastifyInstance } from 'fastify'
import { CoinGecko, CoinGeckoError } from '../coingecko/client.js'
import { deepestIncluded, deepestPool, PoolSummary, tokensMulti } from '../coingecko/onchain.js'
import type { TieredCache } from '../lib/cache.js'
import { lastGood } from '../lib/last-good.js'
import { Catalog } from '../market/catalog.js'
import { windowCandle } from '../market/candle.js'
import { barSeconds, fetchBars, isTimeframe, Timeframe, TIMEFRAMES } from '../market/ohlcv.js'
import { cpmmImpact, cpmmSafeMaxUsd, liquidityHealth } from '../risk/liquidity.js'
import {
  align,
  Aligned,
  correlationMatrix,
  makeGrid,
  MIN_CONFIDENT_SAMPLES,
  MIN_VOL_TRADES,
  present,
  priceChange,
  SECONDS_PER_YEAR,
  stdev,
  volumeMomentum,
} from '../risk/stats.js'
import { computeDrift, loadRegistry, simplePrices, usMarketOpen } from '../risk/xstock.js'
import { isPubkey, WSOL_MINT } from '../solana/rpc.js'
import type { ReserveHistory } from '../store/reserves.js'
import { BENCHMARKS, CBBTC_MINT, MAX_NODES } from './risk.js'

/** CoinGecko lists 800+ Solana xStocks; only a couple of dozen have a pool worth trading. */
export const XSTOCK_COUNT = 14
export const XSTOCK_MIN_RESERVE_USD = 150_000
/** Nobody's position is involved, so impact is measured on this order size. */
export const REFERENCE_ORDER_USD = 1_000

const CRYPTO = [
  { mint: WSOL_MINT, symbol: 'SOL' },
  { mint: CBBTC_MINT, symbol: 'cbBTC' },
  { mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', symbol: 'WETH' },
  { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP' },
  { mint: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', symbol: 'PUMP' },
  { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY' },
  { mint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', symbol: 'TRUMP' },
  { mint: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', symbol: 'Fartcoin' },
  { mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: 'WIF' },
  { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK' },
]

export type MarketToken = { mint: string; symbol: string; kind: 'xstock' | 'crypto' }

export const MAX_PICKS = 10

/** The user's picks always make the map; the shallowest default xStocks give up their places. */
export function withPicks(base: MarketToken[], picks: MarketToken[]): MarketToken[] {
  const fresh = picks.filter((p) => !base.some((b) => b.mint === p.mint))
  const spare = base.length + fresh.length - MAX_NODES
  if (spare <= 0) return [...fresh, ...base]
  const picked = new Set(picks.map((p) => p.mint))
  const drop = new Set(
    base
      .filter((b) => b.kind === 'xstock' && !picked.has(b.mint))
      .slice(-spare)
      .map((b) => b.mint),
  )
  return [...fresh, ...base.filter((b) => !drop.has(b.mint))].slice(0, MAX_NODES)
}

/** Deepest first, dropping pools too thin to trade. */
export function rankXstocks(rows: { mint: string; symbol: string; pool: PoolSummary | null }[]): MarketToken[] {
  return rows
    .filter((r) => r.pool && r.pool.reserveUsd >= XSTOCK_MIN_RESERVE_USD && r.pool.volume24hUsd > 0)
    .sort((a, b) => b.pool!.reserveUsd - a.pool!.reserveUsd)
    .slice(0, XSTOCK_COUNT)
    .map(({ mint, symbol }) => ({ mint, symbol, kind: 'xstock' }))
}

/** A gated endpoint must surface; anything else only costs us that one token. */
export async function optional<T>(p: Promise<T>, fallback: T, onMiss?: () => void): Promise<T> {
  try {
    return await p
  } catch (e) {
    if (e instanceof CoinGeckoError && e.gated) throw e
    onMiss?.()
    return fallback
  }
}

export function marketRoutes(
  app: FastifyInstance,
  deps: { cg: CoinGecko; cache: TieredCache; catalog: Catalog; reserves?: ReserveHistory },
) {
  const { cg, cache, catalog, reserves } = deps
  const universe = () =>
    cache.wrap<MarketToken[]>('market:universe:v1', 6 * 60 * 60_000, async () => {
      const { xstocks } = await loadRegistry(cg, cache)
      const { tokens, pools } = await tokensMulti(cg, Object.keys(xstocks))
      const ranked = rankXstocks(
        [...tokens].map(([mint, t]) => ({
          mint,
          symbol: xstocks[mint]?.symbol ?? '?',
          pool: deepestIncluded(t, pools),
        })),
      )
      if (!ranked.length) throw new Error('No liquid xStocks found')
      return [...ranked, ...CRYPTO.map((c) => ({ ...c, kind: 'crypto' as const }))]
    })

  async function compute(tf: Timeframe, picks: MarketToken[]) {
    const tokens = withPicks(await universe(), picks)
    const step = barSeconds(tf)
    const grid = makeGrid(Date.now() / 1000, step, TIMEFRAMES[tf].limit)
    const annual = Math.sqrt(SECONDS_PER_YEAR / step)
    let failed = 0
    const miss = () => failed++

    const rows = (
      await Promise.all(
        tokens.map(async (t) => {
          const pool = await optional(deepestPool(cg, t.mint), null, miss)
          if (!pool || !(pool.reserveUsd > 0)) return null
          reserves?.record(pool.address, pool.reserveUsd)
          const bars = await optional(fetchBars(cg, pool.chartAddress, t.mint, tf), [], miss)
          return { ...t, pool, series: align(bars, grid, step), candle: windowCandle(bars, tf) }
        }),
      )
    ).filter((r) => r != null)
    if (!rows.length) throw new Error('No market data available')
    // a half-empty map is worse than the last full one, which the caller falls back to
    if (failed > tokens.length / 4) throw new Error(`Market data incomplete: ${failed} lookups failed`)
    const clipped = rows.filter((r) => r.series.clipped).map((r) => `${r.symbol}:${r.series.clipped}`)
    if (clipped.length) app.log.info({ tf, clipped }, 'returns limited to 5 sigma')

    const series = new Map<string, Aligned>(rows.map((r) => [r.mint, r.series]))
    // SOL and BTC are in the universe, so the benchmarks reuse their series.
    for (const b of BENCHMARKS) series.set(b.id, series.get(b.mint) ?? align([], grid, step))
    const matrix = correlationMatrix([...rows.map((r) => r.mint), ...BENCHMARKS.map((b) => b.id)], series)

    const { xstocks: reg } = await loadRegistry(cg, cache)
    const xs = rows.filter((r) => r.kind === 'xstock')
    const px = await optional(
      simplePrices(
        cg,
        xs.map((r) => reg[r.mint].id),
      ),
      {},
    )
    const marketClosed = !usMarketOpen()
    const totalReserve = rows.reduce((s, r) => s + r.pool.reserveUsd, 0)

    return {
      tf,
      label: TIMEFRAMES[tf].label,
      barSeconds: step,
      samples: grid.length,
      computedAt: new Date().toISOString(),
      referenceUsd: REFERENCE_ORDER_USD,
      assets: rows.map((r) => {
        const rets = present(r.series.returns)
        const vol = r.series.observed >= MIN_VOL_TRADES ? stdev(rets) : null
        const reserve = r.pool.reserveUsd
        const change = (w: number) => reserves?.change(r.pool.address, reserve, w) ?? null
        const rc = { '5m': change(300), '1h': change(3600), '24h': change(86400), '7d': change(7 * 86400) }
        const impact = cpmmImpact(REFERENCE_ORDER_USD, reserve)
        const health = liquidityHealth({
          quotedUsd: REFERENCE_ORDER_USD,
          reserveUsd: reserve,
          volume24hUsd: r.pool.volume24hUsd,
          impact,
          reserveChange1h: rc['1h'],
        })
        const firstIdx = r.series.closes.findIndex((c) => c != null)
        const safeUsd = cpmmSafeMaxUsd(reserve)
        const price = r.pool.priceUsd
        return {
          mint: r.mint,
          symbol: r.symbol,
          kind: r.kind,
          priceUsd: price,
          candle: r.candle,
          /** over the selected window, from traded bars */
          change: firstIdx < 0 ? null : priceChange(r.series.closes, r.series.closes.length - 1 - firstIdx),
          /** share of the map's total pool depth: sizes the node */
          weight: reserve / totalReserve,
          vol,
          volAnn: vol == null ? null : vol * annual,
          momentum: volumeMomentum(r.series.volume),
          observed: r.series.observed,
          lowConfidence: rets.length < MIN_CONFIDENT_SAMPLES || r.series.observed < MIN_CONFIDENT_SAMPLES,
          ...(tf === '5m'
            ? { pulse: { priceChange5m: priceChange(r.series.closes, 5), reserveChange5m: rc['5m'] } }
            : {}),
          liquidity: {
            score: health.score,
            components: health.components,
            impact,
            impactSource: 'cpmm' as const,
            reserveUsd: reserve,
            reserveChange: rc,
            safeMax: { usd: safeUsd, units: price ? safeUsd / price : 0, source: 'cpmm' as const, quotes: 0 },
          },
          pool: r.pool,
        }
      }),
      matrix: { ...matrix, minConfidentSamples: MIN_CONFIDENT_SAMPLES },
      xstocks: xs.map((r) =>
        computeDrift(
          { mint: r.mint, symbol: r.symbol, coinId: reg[r.mint].id, dexPriceUsd: r.pool.priceUsd },
          px[reg[r.mint].id],
          marketClosed,
        ),
      ),
      marketClosed,
    }
  }

  app.get<{ Querystring: { q?: string } }>('/market/search', async (req, reply) => {
    const q = (req.query.q ?? '').trim().slice(0, 64)
    try {
      return { assets: q ? await catalog.search(q) : await catalog.browse() }
    } catch (e) {
      req.log.error(e)
      const gated = e instanceof CoinGeckoError && e.gated
      return reply.code(502).send({ error: gated ? 'coingecko_gated' : 'search_unavailable' })
    }
  })

  app.get<{ Querystring: { tf?: string; add?: string } }>('/market/risk', async (req, reply) => {
    const tf = req.query.tf ?? '24h'
    if (!isTimeframe(tf)) return reply.code(400).send({ error: 'invalid_tf', allowed: Object.keys(TIMEFRAMES) })
    const add = [...new Set((req.query.add ?? '').split(',').filter(Boolean))].sort()
    if (add.length > MAX_PICKS || !add.every(isPubkey))
      return reply.code(400).send({ error: 'invalid_add', max: MAX_PICKS })
    try {
      // only CoinGecko-listed tokens can be charted; unknown ones are ignored
      const picks = (await Promise.all(add.map((m) => catalog.get(m)))).filter((x) => x != null)
      // Same answer for everyone, so one computation a minute serves all users.
      // Keyed by the current bar, so the first request after a rollover rebuilds the candles.
      const bar = Math.floor(Date.now() / 1000 / barSeconds(tf))
      const set = `${tf}:${picks.map((p) => p.mint).join()}`
      return await lastGood(cache, `market:${set}`, () =>
        cache.wrap(`market:risk:v4:${bar}:${set}`, 60_000, () => compute(tf, picks)),
      )
    } catch (e) {
      req.log.error(e)
      if (e instanceof CoinGeckoError)
        return reply
          .code(502)
          .send({ error: e.gated ? 'coingecko_gated' : 'coingecko_error', endpoint: e.endpoint, status: e.status })
      return reply.code(502).send({ error: 'upstream_error' })
    }
  })
}
