import { CoinGeckoError } from '../coingecko/client.js'
import type { TieredCache } from './cache.js'

const KEEP_MS = 12 * 60 * 60_000
/** With an older answer at hand, don't keep the user waiting longer than this for a new one. */
const PATIENCE_MS = 15_000

/**
 * Runs `fetcher` and remembers the answer. When the upstream is down or slow, the last good answer is returned
 * with `stale: true`; its own `computedAt` says how old it is. A plan-gated endpoint is never papered over.
 */
export async function lastGood<T extends object>(
  cache: TieredCache,
  key: string,
  fetcher: () => Promise<T>,
  patienceMs = PATIENCE_MS,
): Promise<T & { stale?: true }> {
  const slot = `last:${key}`
  const old = cache.get<T>(slot)
  const run = fetcher().then((v) => (cache.set(slot, v, KEEP_MS), v))
  if (!old) return run
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      run,
      new Promise<never>((_, no) => {
        timer = setTimeout(() => no(new Error('upstream_slow')), patienceMs)
      }),
    ])
  } catch (e) {
    run.catch(() => {}) // a late failure is already covered by the old answer
    if (e instanceof CoinGeckoError && e.gated) throw e
    return { ...old, stale: true }
  } finally {
    clearTimeout(timer)
  }
}
