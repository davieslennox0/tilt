import type { FastifyInstance } from 'fastify'
import { CoinGecko, CoinGeckoError } from '../coingecko/client.js'
import { deepestPool, tokensMulti } from '../coingecko/onchain.js'
import type { Jupiter } from '../jupiter/client.js'
import type { TieredCache } from '../lib/cache.js'
import { historyRow } from '../market/candle.js'
import { barSeconds, fetchBars, isTimeframe, TIMEFRAMES } from '../market/ohlcv.js'
import { isPubkey } from '../solana/rpc.js'

/** Order sizes quoted in focus mode. */
export const IMPACT_SIZES_USD = [100, 1_000, 10_000]

type PnlResp = {
  data: {
    attributes: {
      token_stats: { address: string; average_buy_price_usd: string | null; unrealized_pnl_usd: string | null }[]
    }
  }
}
const num = (s: string | null | undefined) => (s == null || !Number.isFinite(Number(s)) ? null : Number(s))

/** Detail for the one asset in focus. History reuses the bars behind the risk numbers. */
export function assetRoutes(app: FastifyInstance, deps: { cg: CoinGecko; cache: TieredCache; jup?: Jupiter }) {
  const { cg, cache, jup } = deps
  const failed = (e: unknown) =>
    e instanceof CoinGeckoError && e.gated ? { error: 'coingecko_gated' } : { error: 'upstream_error' }

  app.get<{ Params: { mint: string }; Querystring: { tf?: string } }>('/asset/:mint/history', async (req, reply) => {
    const { mint } = req.params
    const tf = req.query.tf ?? '24h'
    if (!isPubkey(mint)) return reply.code(400).send({ error: 'invalid_mint' })
    if (!isTimeframe(tf)) return reply.code(400).send({ error: 'invalid_tf', allowed: Object.keys(TIMEFRAMES) })
    try {
      const pool = await deepestPool(cg, mint)
      const bars = pool ? historyRow(await fetchBars(cg, pool.chartAddress, mint, tf), tf) : []
      return { mint, tf, barSeconds: barSeconds(tf), bars }
    } catch (e) {
      req.log.error(e)
      return reply.code(502).send(failed(e))
    }
  })

  /** Jupiter's price impact for selling $100, $1k and $10k of the asset into USDC. `impact` is null without a route. */
  app.get<{ Params: { mint: string } }>('/asset/:mint/impact', async (req, reply) => {
    const { mint } = req.params
    if (!isPubkey(mint)) return reply.code(400).send({ error: 'invalid_mint' })
    if (!jup) return reply.code(503).send({ error: 'jupiter_unavailable' })
    try {
      return await cache.wrap(`asset:impact:${mint}`, 60_000, async () => {
        const [{ tokens }, pool] = await Promise.all([tokensMulti(cg, [mint]), deepestPool(cg, mint)])
        const decimals = tokens.get(mint)?.attributes.decimals
        const price = num(tokens.get(mint)?.attributes.price_usd) ?? pool?.priceUsd
        if (decimals == null || !price) throw new Error('No price for this asset')
        const sizes = await Promise.all(
          IMPACT_SIZES_USD.map(async (usd) => {
            const raw = BigInt(Math.max(1, Math.floor((usd / price) * 10 ** decimals)))
            const q = await jup.quote(mint, raw)
            return { usd, impact: q?.impact ?? null }
          }),
        )
        return { mint, sizes, quotedAt: new Date().toISOString() }
      })
    } catch (e) {
      req.log.error(e)
      return reply.code(502).send(failed(e))
    }
  })

  /** Average buy price and unrealized PnL, as CoinGecko works them out from the wallet's trades. */
  app.get<{ Params: { pubkey: string; mint: string } }>('/wallet/:pubkey/pnl/:mint', async (req, reply) => {
    const { pubkey, mint } = req.params
    if (!isPubkey(pubkey) || !isPubkey(mint)) return reply.code(400).send({ error: 'invalid_pubkey' })
    try {
      const r = await cg.get<PnlResp>('walletPnl', `/onchain/wallets/${pubkey}/pnl?networks=solana`)
      const t = r.data?.attributes?.token_stats?.find((x) => x.address === mint)
      return { mint, avgBuyUsd: num(t?.average_buy_price_usd), unrealizedUsd: num(t?.unrealized_pnl_usd) }
    } catch (e) {
      // no trades indexed for this wallet
      if (e instanceof CoinGeckoError && e.status === 404) return { mint, avgBuyUsd: null, unrealizedUsd: null }
      req.log.error(e)
      return reply.code(502).send(failed(e))
    }
  })
}
