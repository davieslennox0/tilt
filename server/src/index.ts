import Fastify from "fastify";
import cors from "@fastify/cors";
import { loadEnv } from "./env.js";
import { TieredCache } from "./lib/cache.js";
import { CoinGecko } from "./coingecko/client.js";
import { SolanaRpc } from "./solana/rpc.js";
import { walletRoutes } from "./routes/wallet.js";

const env = loadEnv();
const app = Fastify({ logger: { level: "info" }, trustProxy: true });
const cache = new TieredCache(env.DB_PATH, {
  memMaxBytes: env.CACHE_MEM_MB * 1024 * 1024,
  dbMaxBytes: env.CACHE_DB_MAX_MB * 1024 * 1024,
});
const cg = new CoinGecko({
  key: env.CG_KEY,
  base: env.CG_BASE,
  rpm: env.CG_RPM,
  cache,
});
const rpc = new SolanaRpc(env.RPC_URL);

await app.register(cors, {
  origin: env.CORS_ORIGINS ? env.CORS_ORIGINS.split(",") : false,
});

type KeyInfo = {
  plan: string;
  rate_limit_request_per_minute: number;
  current_remaining_monthly_calls: number;
};
let plan: KeyInfo | null = null;

app.get("/health", async () => {
  const ping = await cg.get<{ gecko_says: string }>("ping", "/ping").then(
    () => true,
    () => false,
  );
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
  };
});

walletRoutes(app, { rpc, cg });

try {
  plan = await cg.get<KeyInfo>("key", "/key");
  app.log.info(
    { plan: plan.plan, rpm: plan.rate_limit_request_per_minute },
    "CoinGecko key OK",
  );
  if (plan.rate_limit_request_per_minute < env.CG_RPM)
    app.log.warn(
      `CG_RPM=${env.CG_RPM} exceeds plan limit ${plan.rate_limit_request_per_minute}`,
    );
} catch (e) {
  app.log.error(e, "CoinGecko /key check failed");
}

const close = async () => {
  await app.close();
  cache.close();
  process.exit(0);
};
process.on("SIGINT", close);
process.on("SIGTERM", close);

await app.listen({ port: env.PORT, host: env.HOST });
