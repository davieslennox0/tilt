import { TokenBucket } from '../lib/token-bucket.js'
import { TieredCache } from '../lib/cache.js'

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

/** Subset of GET /swap/v2/order (quote-only when no taker is given). */
export type JupQuote = {
  inputMint: string
  outputMint: string
  inAmount: string
  outAmount: string
  /** fraction, e.g. "-0.0016" = -0.16% */
  priceImpactPct: string
  inUsdValue?: number
  outUsdValue?: number
  router?: string
  routePlan?: { swapInfo?: { label?: string } }[]
}

export type Quote = {
  /** raw input amount (string: the quote is cached as JSON) */
  inAmount: string
  /** USD out when selling into USDC (outAmount / 1e6) */
  outUsd: number
  /** |price impact| as a fraction */
  impact: number
  route: string[]
  quotedAt: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Jupiter Swap V2 quotes. Keyless access is ~0.5 req/s, so everything goes
 * through a token bucket (JUP_RPM) and a 60 s cache keyed by mints + amount.
 */
export class Jupiter {
  readonly bucket: TokenBucket
  stats = { ok: 0, fail: 0, rateLimited: 0 }

  constructor(
    private readonly o: { base: string; apiKey?: string; rpm: number; cache: TieredCache; fetchImpl?: typeof fetch },
  ) {
    this.bucket = new TokenBucket(o.rpm, Math.max(1, Math.min(10, Math.floor(o.rpm / 3))))
  }

  /** Quote selling `amount` raw units of `inputMint` for `outputMint` (default USDC). null = no route. */
  quote(inputMint: string, amount: bigint, outputMint = USDC_MINT): Promise<Quote | null> {
    if (amount <= 0n) return Promise.resolve(null)
    const key = `jup:q:${inputMint}:${outputMint}:${amount}`
    return this.o.cache.wrap(key, 60_000, () => this.fetchQuote(inputMint, outputMint, amount))
  }

  private async fetchQuote(inputMint: string, outputMint: string, amount: bigint, attempt = 0): Promise<Quote | null> {
    await this.bucket.take()
    const url = `${this.o.base}/order?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}`
    const headers: Record<string, string> = { accept: 'application/json' }
    if (this.o.apiKey) headers['x-api-key'] = this.o.apiKey
    let res: Response
    try {
      res = await (this.o.fetchImpl ?? fetch)(url, { headers, signal: AbortSignal.timeout(10_000) })
    } catch (e) {
      if (attempt < 2) {
        await sleep(500 * 2 ** attempt)
        return this.fetchQuote(inputMint, outputMint, amount, attempt + 1)
      }
      this.stats.fail++
      throw e
    }
    if (res.status === 429) {
      this.stats.rateLimited++
      if (attempt < 3) {
        const reset = Number(res.headers.get('x-ratelimit-reset'))
        const wait = reset ? Math.max(1000, reset * 1000 - Date.now()) : 2000 * 2 ** attempt
        await sleep(Math.min(wait, 15_000))
        return this.fetchQuote(inputMint, outputMint, amount, attempt + 1)
      }
    }
    const body = (await res.json().catch(() => null)) as (JupQuote & { error?: string; errorCode?: string }) | null
    if (!res.ok || !body || !body.outAmount) {
      // 400 "no route" / "could not find any route" is an answer, not an outage
      this.stats.fail++
      return null
    }
    this.stats.ok++
    return {
      inAmount: body.inAmount,
      outUsd: outputMint === USDC_MINT ? Number(body.outAmount) / 1e6 : (body.outUsdValue ?? 0),
      impact: Math.abs(Number(body.priceImpactPct) || 0),
      route: (body.routePlan ?? []).map((r) => r.swapInfo?.label ?? '?'),
      quotedAt: Date.now(),
    }
  }
}
