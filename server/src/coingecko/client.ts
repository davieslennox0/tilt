import { TokenBucket } from '../lib/token-bucket.js'
import { TieredCache } from '../lib/cache.js'
import { ENDPOINTS, EndpointId } from './endpoints.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class CoinGeckoError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly endpoint: EndpointId,
    /** true when the response says the endpoint is above our plan. */
    readonly gated: boolean,
  ) {
    super(message)
  }
}

export type EndpointStatus = { ok: number; fail: number; lastStatus?: number; lastError?: string; lastAt?: string }

type Opts = { key: string; base: string; rpm: number; cache: TieredCache; fetchImpl?: typeof fetch }

export class CoinGecko {
  readonly bucket: TokenBucket
  readonly status: Partial<Record<EndpointId, EndpointStatus>> = {}
  private readonly f: typeof fetch

  constructor(private readonly o: Opts) {
    this.bucket = new TokenBucket(o.rpm)
    this.f = o.fetchImpl ?? fetch
  }

  /**
   * GET a CoinGecko path through cache + rate limiter.
   * `path` is the concrete path (placeholders filled), `id` names the endpoint for TTL and stats.
   */
  get<T>(id: EndpointId, path: string): Promise<T> {
    return this.o.cache.wrap(`cg:${path}`, ENDPOINTS[id].ttlMs, () => this.fetchJson<T>(id, path))
  }

  /** Rate-limited fetch with no response caching (for large responses where only a derived value is cached). */
  raw<T>(id: EndpointId, path: string): Promise<T> {
    return this.fetchJson<T>(id, path)
  }

  private async fetchJson<T>(id: EndpointId, path: string, attempt = 0): Promise<T> {
    await this.bucket.take()
    let res: Response
    try {
      res = await this.f(this.o.base + path, {
        headers: { accept: 'application/json', 'x-cg-pro-api-key': this.o.key },
        signal: AbortSignal.timeout(15_000),
      })
    } catch (e) {
      // network-level failure (reset, DNS, timeout): retry with backoff
      if (attempt < 2) {
        await sleep(300 * 2 ** attempt)
        return this.fetchJson<T>(id, path, attempt + 1)
      }
      throw e
    }
    const st = (this.status[id] ??= { ok: 0, fail: 0 })
    st.lastStatus = res.status
    st.lastAt = new Date().toISOString()

    if (res.ok) {
      st.ok++
      return (await res.json()) as T
    }

    const body = await res.text().catch(() => '')
    if (res.status === 429 && attempt < 2) {
      const ra = Number(res.headers.get('retry-after')) || 2 ** attempt * 2
      await new Promise((r) => setTimeout(r, ra * 1000))
      return this.fetchJson<T>(id, path, attempt + 1)
    }
    st.fail++
    // A 404 on token-specific onchain endpoints means "not indexed", not an outage.
    const gated = res.status === 401 || res.status === 403 || /plan|upgrade|exclusive|subscribe/i.test(body)
    st.lastError = body.slice(0, 300)
    throw new CoinGeckoError(
      `CoinGecko ${res.status} on ${ENDPOINTS[id].path}: ${body.slice(0, 200)}`,
      res.status,
      id,
      gated,
    )
  }
}
