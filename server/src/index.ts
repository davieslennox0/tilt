import Fastify from 'fastify'
import cors from '@fastify/cors'
import { loadEnv } from './env.js'
import { TieredCache } from './lib/cache.js'
import { CoinGecko } from './coingecko/client.js'
import { SolanaRpc } from './solana/rpc.js'
import { walletRoutes } from './routes/wallet.js'
import { riskRoutes } from './routes/risk.js'
import { Jupiter } from './jupiter/client.js'
import { ReserveHistory } from './store/reserves.js'
import Database from 'better-sqlite3'
import { Cerebras } from './llm/cerebras.js'
import { copilotRoutes } from './routes/copilot.js'
import { executeRoutes } from './routes/execute.js'
import { ActivityLog } from './store/activity.js'
import { TwapStore } from './store/twap.js'
import { Watchers } from './store/watchers.js'
import { twapRoutes } from './routes/twap.js'
import { startAlerts } from './alerts/poller.js'
import { crashRoutes } from './routes/crash.js'
import { assetRoutes } from './routes/asset.js'
import { Catalog } from './market/catalog.js'
import { marketRoutes } from './routes/market.js'
import { priceRoutes } from './routes/prices.js'
import { rateLimit } from './lib/rate-limit.js'

const env = loadEnv()
const app = Fastify({ logger: { level: 'info' }, trustProxy: 'loopback' })
const cache = new TieredCache(env.DB_PATH, {
  memMaxBytes: env.CACHE_MEM_MB * 1024 * 1024,
  dbMaxBytes: env.CACHE_DB_MAX_MB * 1024 * 1024,
})
const cg = new CoinGecko({
  key: env.CG_KEY,
  base: env.CG_BASE,
  rpm: env.CG_RPM,
  cache,
})
const rpc = new SolanaRpc(env.RPC_URL)
const jup = new Jupiter({ base: env.JUP_BASE, apiKey: env.JUP_API_KEY || undefined, rpm: env.JUP_RPM, cache })
const stateDb = new Database(env.DB_PATH)
stateDb.pragma('journal_mode = WAL')
const reserves = new ReserveHistory(stateDb)
const activity = new ActivityLog(stateDb)
const twaps = new TwapStore(stateDb)
const watchers = new Watchers(stateDb)
const llm = env.CEREBRAS_API_KEY ? new Cerebras({ apiKey: env.CEREBRAS_API_KEY, model: env.CEREBRAS_MODEL }) : undefined

await app.register(cors, {
  origin: env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',') : false,
})

rateLimit(app)
// anything a route didn't handle is an upstream hiccup to the caller; the details stay in the log
app.setErrorHandler((e: Error & { statusCode?: number }, req, reply) => {
  const status = e.statusCode && e.statusCode < 500 ? e.statusCode : 502
  if (status === 502) req.log.error(e)
  return reply.code(status).send({ error: status === 502 ? 'upstream_error' : 'invalid_request' })
})

type KeyInfo = {
  plan: string
  rate_limit_request_per_minute: number
  current_remaining_monthly_calls: number
}
let plan: KeyInfo | null = null

app.get('/health', async () => {
  const ping = await cg.get<{ gecko_says: string }>('ping', '/ping').then(
    () => true,
    () => false,
  )
  return {
    ok: ping,
    cg: {
      ping,
      plan: plan?.plan ?? null,
      rpmLimit: plan?.rate_limit_request_per_minute ?? null,
      rpmConfigured: env.CG_RPM,
      remainingMonthly: plan?.current_remaining_monthly_calls ?? null,
      queued: cg.bucket.pending,
      endpoints: cg.status,
    },
    cache: { hits: cache.hits, misses: cache.misses },
    jupiter: { ...jup.stats, queued: jup.bucket.pending, keyed: !!env.JUP_API_KEY },
    llm: llm ? { provider: 'cerebras', model: llm.model, ...llm.stats } : null,
    alerts: alerts.stats,
  }
})

crashRoutes(app, stateDb)
walletRoutes(app, { rpc, cg, jup, reserves, cache })
const { computeRisk } = riskRoutes(app, { rpc, cg, jup, reserves, cache })
priceRoutes(app, { cg })
const catalog = new Catalog(cg, cache)
marketRoutes(app, { cg, cache, catalog, reserves })
assetRoutes(app, { cg, cache, jup })
copilotRoutes(app, { cache, cg, jup, llm, computeRisk })
executeRoutes(app, { rpc, jup, cg, cache, activity, catalog, twapIntervalMs: env.TWAP_INTERVAL_MIN * 60_000 })
twapRoutes(app, {
  rpc,
  jup,
  cg,
  cache,
  twaps,
  activity,
  intervalMs: env.TWAP_INTERVAL_MIN * 60_000,
  pushAccessToken: env.EXPO_PUSH_ACCESS_TOKEN,
})
const alerts = startAlerts(app, {
  rpc,
  cg,
  cache,
  reserves,
  watchers,
  activity,
  maxWallets: env.ALERTS_MAX_WALLETS,
  pushAccessToken: env.EXPO_PUSH_ACCESS_TOKEN,
})

try {
  plan = await cg.get<KeyInfo>('key', '/key')
  app.log.info({ plan: plan.plan, rpm: plan.rate_limit_request_per_minute }, 'CoinGecko key OK')
  if (plan.rate_limit_request_per_minute < env.CG_RPM)
    app.log.warn(`CG_RPM=${env.CG_RPM} exceeds plan limit ${plan.rate_limit_request_per_minute}`)
} catch (e) {
  app.log.error(e, 'CoinGecko /key check failed')
}

const close = async () => {
  await app.close()
  cache.close()
  stateDb.close()
  process.exit(0)
}
process.on('SIGINT', close)
process.on('SIGTERM', close)

await app.listen({ port: env.PORT, host: env.HOST })
