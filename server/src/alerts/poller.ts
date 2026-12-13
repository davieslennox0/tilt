import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { CoinGecko } from '../coingecko/client.js'
import { TieredCache } from '../lib/cache.js'
import { sendPush, isExpoToken, PushMessage } from '../push/expo.js'
import { computeDrift, loadRegistry, simplePrices, usMarketOpen } from '../risk/xstock.js'
import { isPubkey, SolanaRpc } from '../solana/rpc.js'
import { ActivityLog } from '../store/activity.js'
import { ReserveHistory } from '../store/reserves.js'
import { Watchers } from '../store/watchers.js'
import { Holding, scanWallet } from '../routes/wallet.js'

/** Spec: liquidity down > 30% within 1h. */
export const LIQUIDITY_DROP_1H = -0.3
/** Ignore crumbs: only positions at least this share of the wallet raise alerts. */
export const ALERT_MIN_WEIGHT = 0.02
export const ALERT_COOLDOWN_MS = 6 * 3600_000
export const POLL_MS = 60_000

export type Alert = { key: string; type: 'liquidity_drop' | 'xstock_drift'; symbol: string; mint: string; message: string; value: number; marketClosed?: boolean }

export function liquidityAlerts(holdings: Holding[], change1h: (pool: string, reserve: number) => number | null): Alert[] {
  const out: Alert[] = []
  for (const h of holdings) {
    if (!h.pool || h.weight < ALERT_MIN_WEIGHT || h.dust) continue
    const ch = change1h(h.pool.address, h.pool.reserveUsd)
    if (ch != null && ch < LIQUIDITY_DROP_1H) {
      out.push({
        key: `liq:${h.pool.address}`,
        type: 'liquidity_drop',
        symbol: h.symbol,
        mint: h.mint,
        value: ch,
        message: `${h.symbol} pool liquidity fell ${Math.round(-ch * 100)}% in the last hour. Exits are getting more expensive.`,
      })
    }
  }
  return out
}

/**
 * Every 60 s, for each watched wallet (round-robin, bounded): a Jupiter-free scan
 * (which also records pool reserves), then liquidity-drop and xStock-drift checks.
 */
export function startAlerts(
  app: FastifyInstance,
  deps: { rpc: SolanaRpc; cg: CoinGecko; cache: TieredCache; reserves: ReserveHistory; watchers: Watchers; activity: ActivityLog; maxWallets: number; pushAccessToken?: string },
) {
  const Reg = z.object({ owner: z.string().refine(isPubkey), pushToken: z.string().max(200) })
  app.post('/alerts/register', async (req, reply) => {
    const p = Reg.safeParse(req.body)
    if (!p.success || !isExpoToken(p.data.pushToken)) return reply.code(400).send({ error: 'invalid_body' })
    deps.watchers.upsert(p.data.owner, p.data.pushToken)
    return { ok: true }
  })
  app.post('/alerts/unregister', async (req, reply) => {
    const p = z.object({ owner: z.string().refine(isPubkey) }).safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'invalid_body' })
    deps.watchers.remove(p.data.owner)
    return { ok: true }
  })

  let running = false
  const stats = { runs: 0, wallets: 0, alerts: 0, errors: 0 }
  const tick = async () => {
    if (running) return
    running = true
    try {
      stats.runs++
      const registry = await loadRegistry(deps.cg, deps.cache)
      const marketClosed = !usMarketOpen()
      for (const w of deps.watchers.all(deps.maxWallets)) {
        try {
          const scan = await scanWallet(w.owner, { rpc: deps.rpc, cg: deps.cg, reserves: deps.reserves })
          stats.wallets++
          const alerts = liquidityAlerts(scan.holdings, (pool, reserve) => deps.reserves.change(pool, reserve, 3600))
          const xs = scan.holdings.filter((h) => registry.xstocks[h.mint] && h.weight >= ALERT_MIN_WEIGHT)
          if (xs.length) {
            const px = await simplePrices(deps.cg, xs.map((h) => registry.xstocks[h.mint].id))
            for (const h of xs) {
              const x = registry.xstocks[h.mint]
              const d = computeDrift({ mint: h.mint, symbol: x.symbol, coinId: x.id, dexPriceUsd: h.priceUsd || null }, px[x.id], marketClosed)
              if (d.flagged && d.drift != null)
                alerts.push({
                  key: `drift:${h.mint}`,
                  type: 'xstock_drift',
                  symbol: x.symbol,
                  mint: h.mint,
                  value: d.drift,
                  marketClosed,
                  message: `${x.symbol} trades ${(d.drift * 100).toFixed(2)}% ${d.drift > 0 ? 'above' : 'below'} its reference price${marketClosed ? ' (US market closed)' : ''}.`,
                })
            }
          }
          const msgs: PushMessage[] = []
          for (const a of alerts) {
            if (!deps.watchers.claim(`${w.owner}:${a.key}`, ALERT_COOLDOWN_MS)) continue
            stats.alerts++
            deps.activity.add({ owner: w.owner, kind: 'alert', cardId: null, detail: a })
            msgs.push({ to: w.pushToken, title: a.type === 'liquidity_drop' ? `${a.symbol} liquidity draining` : `${a.symbol} price drift`, body: a.message, data: { type: 'alert', alert: a.type, mint: a.mint } })
          }
          if (msgs.length) await sendPush(msgs, deps.pushAccessToken)
        } catch (e) {
          stats.errors++
          app.log.warn({ owner: w.owner, err: (e as Error).message }, 'alert scan failed')
        }
      }
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void tick(), POLL_MS)
  app.addHook('onClose', async () => clearInterval(timer))
  return { tick, stats }
}
