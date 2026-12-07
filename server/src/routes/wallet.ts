import type { FastifyInstance } from 'fastify'
import { CoinGecko, CoinGeckoError } from '../coingecko/client.js'
import { CgToken, deepestPool, PoolSummary, tokenPrices, tokensMulti } from '../coingecko/onchain.js'
import { isPubkey, RawHolding, SolanaRpc } from '../solana/rpc.js'

export type Holding = {
  mint: string
  program: RawHolding['program']
  symbol: string
  name: string
  image: string | null
  decimals: number
  amount: number
  priceUsd: number
  valueUsd: number
  weight: number
  cgCoinId: string | null
  dark: boolean
  warning: string | null
  pool: PoolSummary | null
}

export type ScanResult = {
  owner: string
  scannedAt: string
  totalUsd: number
  counts: { holdings: number; priced: number; dark: number }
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
  const total = rows.reduce((s, r) => s + r.valueUsd, 0)
  for (const r of rows) r.weight = total > 0 ? r.valueUsd / total : 0
  return rows.sort((a, b) => b.valueUsd - a.valueUsd || Number(a.dark) - Number(b.dark))
}

export async function scanWallet(owner: string, rpc: SolanaRpc, cg: CoinGecko): Promise<ScanResult> {
  const raw = await rpc.holdings(owner)
  const mints = raw.map((h) => h.mint)
  const [meta, prices] = await Promise.all([tokensMulti(cg, mints), tokenPrices(cg, mints)])
  const pools = new Map<string, PoolSummary | null>()
  await Promise.all(
    [...meta.keys()].map(async (m) => {
      pools.set(m, await deepestPool(cg, m))
    }),
  )
  const holdings = buildHoldings(raw, meta, prices, pools)
  const dark = holdings.filter((h) => h.dark).length
  return {
    owner,
    scannedAt: new Date().toISOString(),
    totalUsd: holdings.reduce((s, h) => s + h.valueUsd, 0),
    counts: { holdings: holdings.length, priced: holdings.length - dark, dark },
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
