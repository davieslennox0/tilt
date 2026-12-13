import 'dotenv/config'
import { z } from 'zod'

const Env = z.object({
  PORT: z.coerce.number().int().default(8790),
  HOST: z.string().default('127.0.0.1'),
  CG_KEY: z.string().min(1, 'CG_KEY is required'),
  CG_RPM: z.coerce.number().int().positive().default(500),
  CG_BASE: z.string().url().default('https://pro-api.coingecko.com/api/v3'),
  RPC_URL: z.string().url('RPC_URL must be a mainnet RPC URL'),
  DB_PATH: z.string().default('./data/tilt.db'),
  CACHE_MEM_MB: z.coerce.number().positive().default(16),
  CACHE_DB_MAX_MB: z.coerce.number().positive().default(64),
  CORS_ORIGINS: z.string().default(''),
  JUP_BASE: z.string().url().default('https://api.jup.ag/swap/v2'),
  JUP_API_KEY: z.string().optional(),
  /** keyless Jupiter is ~0.5 req/s; raise with a key */
  JUP_RPM: z.coerce.number().int().positive().default(25),
  /** copilot LLM (Cerebras, OpenAI-compatible). Without a key the copilot falls back to rule-based cards. */
  CEREBRAS_API_KEY: z.string().optional(),
  CEREBRAS_MODEL: z.string().default('gpt-oss-120b'),
  /** optional: only needed if Expo push security is enabled for the project */
  EXPO_PUSH_ACCESS_TOKEN: z.string().optional(),
  TWAP_INTERVAL_MIN: z.coerce.number().int().min(2).max(240).default(10),
  /** watched wallets scanned per 60 s alert pass */
  ALERTS_MAX_WALLETS: z.coerce.number().int().positive().default(20),
})

export type Env = z.infer<typeof Env>

export function loadEnv(src: NodeJS.ProcessEnv = process.env): Env {
  const parsed = Env.safeParse(src)
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid environment:\n${msg}`)
  }
  return parsed.data
}
