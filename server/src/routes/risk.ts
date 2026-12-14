import type { FastifyInstance } from 'fastify'
import { CoinGeckoError } from '../coingecko/client.js'
import { deepestPool, PoolSummary } from '../coingecko/onchain.js'
import { TieredCache } from '../lib/cache.js'
import { lastGood } from '../lib/last-good.js'
import { Candle, windowCandle } from '../market/candle.js'
import { barSeconds, fetchBars, isTimeframe, Timeframe, TIMEFRAMES } from '../market/ohlcv.js'
import { cpmmImpact, liquidityHealth, searchSafeMax, SafeMax } from '../risk/liquidity.js'
import {
  align,
  Aligned,
  beta,
  correlationMatrix,
  flatBars,
  hhi,
  makeGrid,
  MIN_CONFIDENT_SAMPLES,
  MIN_VOL_TRADES,
  portfolioReturns,
  present,
  priceChange,
  SECONDS_PER_YEAR,
  STABLE_MINTS,
  stdev,
  volumeMomentum,
} from '../risk/stats.js'
import { computeDrift, Drift, loadRegistry, simplePrices, usMarketOpen } from '../risk/xstock.js'
import { isPubkey, WSOL_MINT } from '../solana/rpc.js'
import { Holding, scanWallet, ScanDeps, ScanResult } from './wallet.js'

/** Terrain cap: top holdings by exit value become nodes; the rest are "Other". */
export const MAX_NODES = 25
/** Safe-max-order searches run for this many holdings (by quoted value), in the background. */
export const SAFE_MAX_TOP_N = 10
export const CBBTC_MINT = 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij'
export const BENCHMARKS = [
  { id: 'SOL', mint: WSOL_MINT },
  { id: 'BTC', mint: CBBTC_MINT },
] as const

export type AssetRisk = {
  mint: string
  symbol: string
  weight: number
  exitUsd: number
  quotedUsd: number
  /** per-bar stdev of log returns */
  vol: number | null
  /** annualised from per-bar vol */
  volAnn: number | null
  /** recent-quarter volume ÷ earlier volume */
  momentum: number | null
  /** bars that actually traded in the window */
  observed: number
  lowConfidence: boolean
  candle: Candle | null
  /** 5m view only: raw 5-minute price change and reserve change */
  pulse?: { priceChange5m: number | null; reserveChange5m: number | null }
  liquidity: {
    score: number
    components: ReturnType<typeof liquidityHealth>['components']
    impact: number | null
    impactSource: 'jupiter' | 'cpmm'
    reserveUsd: number
    reserveChange: { '5m': number | null; '1h': number | null; '24h': number | null; '7d': number | null }
    safeMax: SafeMax | { usd: number; units: number; source: 'cpmm' | 'pending'; quotes: 0 }
  }
  pool: PoolSummary | null
  /** raw on-chain balance + decimals (execution sizing) */
  rawAmount: string
  decimals: number
}

export type RiskResult = {
  owner: string
  tf: Timeframe
  label: string
  barSeconds: number
  samples: number
  computedAt: string
  totals: ScanResult['totals']
  dust: ScanResult['dust']
  /** holdings beyond MAX_NODES, grouped */
  other: { count: number; exitUsd: number; weight: number }
  assets: AssetRisk[]
  benchmarks: { id: string; mint: string; vol: number | null; volAnn: number | null; observed: number }[]
  /** ρ and covariance over assets (by mint) + benchmarks (by id SOL/BTC); n = aligned return pairs per cell */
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

const RESERVE_WINDOWS = { '5m': 300, '1h': 3600, '24h': 86400, '7d': 7 * 86400 } as const

export function riskRoutes(app: FastifyInstance, deps: ScanDeps & { cache: TieredCache }) {
  // background safe-max searches, deduped per mint+amount; results cached 60 s
  const inflight = new Map<string, Promise<SafeMax | null>>()

  function safeMaxFor(h: Holding): SafeMax | null | 'pending' {
    if (!deps.jup || !h.pool) return null
    const key = `safemax:${h.mint}:${h.rawAmount}`
    const hit = deps.cache.get<SafeMax | null>(key)
    if (hit !== undefined) return hit
    if (!inflight.has(key)) {
      const jup = deps.jup
      const p = searchSafeMax({
        quote: (raw) => jup.quote(h.mint, raw),
        positionRaw: BigInt(h.rawAmount),
        decimals: h.decimals,
        priceUsd: h.priceUsd,
        reserveUsd: h.pool.reserveUsd,
      })
        .then((r) => (deps.cache.set(key, r, 60_000), r))
        .catch(() => null)
        .finally(() => inflight.delete(key))
      inflight.set(key, p)
    }
    return 'pending'
  }

  app.get<{ Params: { pubkey: string }; Querystring: { tf?: string } }>('/wallet/:pubkey/risk', async (req, reply) => {
    const { pubkey } = req.params
    const tf = req.query.tf ?? '24h'
    if (!isPubkey(pubkey)) return reply.code(400).send({ error: 'invalid_pubkey' })
    if (!isTimeframe(tf)) return reply.code(400).send({ error: 'invalid_tf', allowed: Object.keys(TIMEFRAMES) })
    try {
      return await lastGood(deps.cache, `risk:${pubkey}:${tf}`, () => computeRisk(pubkey, tf))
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

  /** Shared with the copilot: 20 s cache so a card request right after a terrain load reuses the math. */
  const computeShared = (owner: string, tf: Timeframe) =>
    deps.cache.wrap<RiskResult>(`risk:${owner}:${tf}`, 20_000, () => computeRisk(owner, tf))
  return { computeRisk: computeShared }

  async function computeRisk(owner: string, tf: Timeframe): Promise<RiskResult> {
    const { cg } = deps
    const scan = await scanWallet(owner, deps)
    const nodes = scan.holdings.filter((h) => h.pool).slice(0, MAX_NODES)
    const rest = scan.holdings.filter((h) => !nodes.includes(h))
    const step = barSeconds(tf)
    const t = TIMEFRAMES[tf]
    const grid = makeGrid(Date.now() / 1000, step, t.limit)

    // benchmark pools (deepest SOL / cbBTC pools, cached 60 s)
    const benchPools = await Promise.all(BENCHMARKS.map((b) => deepestPool(cg, b.mint)))

    // OHLCV for every node + benchmark, aligned on one grid
    const series = new Map<string, Aligned>()
    const candles = new Map<string, Candle | null>()
    await Promise.all([
      ...nodes.map(async (h) => {
        const bars = STABLE_MINTS.has(h.mint) ? flatBars(grid) : await fetchBars(cg, h.pool!.chartAddress, h.mint, tf)
        series.set(h.mint, align(bars, grid, step))
        candles.set(h.mint, windowCandle(bars, tf))
      }),
      ...BENCHMARKS.map(async (b, i) => {
        const p = benchPools[i]
        series.set(b.id, align(p ? await fetchBars(cg, p.chartAddress, b.mint, tf) : [], grid, step))
      }),
    ])

    const annual = Math.sqrt(SECONDS_PER_YEAR / step)
    const ids = [...nodes.map((h) => h.mint), ...BENCHMARKS.map((b) => b.id)]
    const matrix = correlationMatrix(ids, series)

    // portfolio: exit-weighted over nodes
    const weights = new Map(nodes.map((h) => [h.mint, h.exitUsd]))
    const rp = portfolioReturns(weights, series, grid.length)
    const b = beta(rp, series.get('SOL')!.returns)
    const pvol = stdev(present(rp))
    const conc = hhi(scan.holdings.map((h) => h.exitUsd))

    // xStock drift
    const registry = await loadRegistry(cg, deps.cache)
    const xs = scan.holdings.filter((h) => registry.xstocks[h.mint])
    const marketClosed = !usMarketOpen()
    const cgPx = await simplePrices(
      cg,
      xs.map((h) => registry.xstocks[h.mint].id),
    )
    const xstocks = xs.map((h) =>
      computeDrift(
        {
          mint: h.mint,
          symbol: h.symbol,
          coinId: registry.xstocks[h.mint].id,
          dexPriceUsd: h.pool?.priceUsd ?? h.priceUsd,
        },
        cgPx[registry.xstocks[h.mint].id],
        marketClosed,
      ),
    )

    const safeMaxRank = new Set(
      [...scan.holdings]
        .sort((a, b) => b.quotedUsd - a.quotedUsd)
        .slice(0, SAFE_MAX_TOP_N)
        .map((h) => h.mint),
    )

    const assets: AssetRisk[] = nodes.map((h) => {
      const s = series.get(h.mint)!
      const rets = present(s.returns)
      const vol = STABLE_MINTS.has(h.mint) || s.observed >= MIN_VOL_TRADES ? stdev(rets) : null
      const reserve = h.pool!.reserveUsd
      const rc = Object.fromEntries(
        Object.entries(RESERVE_WINDOWS).map(([k, w]) => [
          k,
          deps.reserves?.change(h.pool!.address, reserve, w) ?? null,
        ]),
      ) as AssetRisk['liquidity']['reserveChange']
      const impact = h.exitImpact ?? cpmmImpact(h.quotedUsd, reserve)
      const health = liquidityHealth({
        quotedUsd: h.quotedUsd,
        reserveUsd: reserve,
        volume24hUsd: h.pool!.volume24hUsd,
        impact,
        reserveChange1h: rc['1h'],
      })
      const sm = safeMaxRank.has(h.mint) ? safeMaxFor(h) : null
      const cpmmMax = Math.min(h.quotedUsd, ((reserve / 2) * 0.01) / 0.99)
      return {
        mint: h.mint,
        symbol: h.symbol,
        weight: h.weight,
        exitUsd: h.exitUsd,
        quotedUsd: h.quotedUsd,
        vol,
        volAnn: vol == null ? null : vol * annual,
        momentum: volumeMomentum(s.volume),
        observed: s.observed,
        lowConfidence:
          !STABLE_MINTS.has(h.mint) && (rets.length < MIN_CONFIDENT_SAMPLES || s.observed < MIN_CONFIDENT_SAMPLES),
        candle: candles.get(h.mint) ?? null,
        ...(tf === '5m' ? { pulse: { priceChange5m: priceChange(s.closes, 5), reserveChange5m: rc['5m'] } } : {}),
        liquidity: {
          score: health.score,
          components: health.components,
          impact,
          impactSource: h.exitImpact != null ? 'jupiter' : 'cpmm',
          reserveUsd: reserve,
          reserveChange: rc,
          safeMax:
            sm && sm !== 'pending'
              ? sm
              : {
                  usd: cpmmMax,
                  units: h.priceUsd > 0 ? cpmmMax / h.priceUsd : 0,
                  source: sm === 'pending' ? 'pending' : 'cpmm',
                  quotes: 0,
                },
        },
        pool: h.pool,
        rawAmount: h.rawAmount,
        decimals: h.decimals,
      }
    })

    const restExit = rest.reduce((s, h) => s + h.exitUsd, 0)
    return {
      owner,
      tf,
      label: t.label,
      barSeconds: step,
      samples: grid.length,
      computedAt: new Date().toISOString(),
      totals: scan.totals,
      dust: scan.dust,
      other: { count: rest.length, exitUsd: restExit, weight: rest.reduce((s, h) => s + h.weight, 0) },
      assets,
      benchmarks: BENCHMARKS.map((bm) => {
        const s = series.get(bm.id)!
        const v = stdev(present(s.returns))
        return { id: bm.id, mint: bm.mint, vol: v, volAnn: v == null ? null : v * annual, observed: s.observed }
      }),
      matrix: { ...matrix, minConfidentSamples: MIN_CONFIDENT_SAMPLES },
      portfolio: {
        betaToSol: b.beta,
        betaSamples: b.n,
        vol: pvol,
        volAnn: pvol == null ? null : pvol * annual,
        hhi: conc.hhi,
        effectiveN: conc.effectiveN,
      },
      xstocks,
      marketClosed,
    }
  }
}
