import type { FastifyInstance } from 'fastify'

const WINDOW_MS = 60_000
export const LIMITS = {
  /** everything from one address */
  all: 300,
  /** requests that make us quote, build or simulate swaps */
  heavy: 30,
}
const HEAVY = /^\/(execute\/(build|buy|simulate)|twap\/)/
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
/** True only for processes on this server: Caddy always adds the caller's address. */
export const isLocal = (ip: string) => LOCAL.has(ip)

/** Fixed one-minute window per address. Counters live in memory and are dropped every window. */
export function rateLimit(app: FastifyInstance, limits = LIMITS, skipLocal = true) {
  let start = 0
  const hits = new Map<string, number>()
  app.addHook('onRequest', async (req, reply) => {
    if (skipLocal && isLocal(req.ip)) return
    const now = Date.now()
    if (now - start > WINDOW_MS) {
      start = now
      hits.clear()
    }
    const count = (key: string) => {
      const n = (hits.get(key) ?? 0) + 1
      hits.set(key, n)
      return n
    }
    const over = count(req.ip) > limits.all || (HEAVY.test(req.url) && count(`h:${req.ip}`) > limits.heavy)
    if (!over) return
    const wait = Math.max(1, Math.ceil((start + WINDOW_MS - now) / 1000))
    return reply.code(429).header('retry-after', wait).send({ error: 'rate_limited' })
  })
}
