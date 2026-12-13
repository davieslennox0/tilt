import type { FastifyInstance } from 'fastify'
import { CoinGecko, CoinGeckoError } from '../coingecko/client.js'
import { MULTI_BATCH } from '../coingecko/endpoints.js'
import { tokenPrices } from '../coingecko/onchain.js'
import { isPubkey } from '../solana/rpc.js'

/** Live prices for the tokens on screen. The app polls every 15 s; CoinGecko responses are cached for 15 s. */
export function priceRoutes(app: FastifyInstance, deps: { cg: CoinGecko }) {
  app.get<{ Querystring: { mints?: string } }>('/prices', async (req, reply) => {
    // sorted, so everyone looking at the same map shares one cache entry
    const mints = [...new Set((req.query.mints ?? '').split(',').filter(Boolean))].sort()
    if (!mints.length || mints.length > MULTI_BATCH || !mints.every(isPubkey))
      return reply.code(400).send({ error: 'invalid_mints', max: MULTI_BATCH })
    try {
      return { prices: Object.fromEntries(await tokenPrices(deps.cg, mints)) }
    } catch (e) {
      req.log.error(e)
      if (e instanceof CoinGeckoError)
        return reply.code(502).send({ error: e.gated ? 'coingecko_gated' : 'coingecko_error', status: e.status })
      return reply.code(502).send({ error: 'upstream_error' })
    }
  })
}
