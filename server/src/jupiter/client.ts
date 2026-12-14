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
  /** raw output amount */
  outAmount: string
  /** USD out when selling into USDC (outAmount / 1e6) */
  outUsd: number
  /** |price impact| as a fraction */
  impact: number
  route: string[]
  quotedAt: number
}

/** |price impact|. When Jupiter doesn't state it, the USD values give it; failing that, treat it as total. */
export function impactOf(q: { priceImpactPct?: string | null; inUsdValue?: number; outUsdValue?: number }): number {
  const stated = q.priceImpactPct == null || q.priceImpactPct === '' ? NaN : Number(q.priceImpactPct)
  if (Number.isFinite(stated)) return Math.abs(stated)
  if (q.inUsdValue && q.outUsdValue) return Math.max(0, 1 - q.outUsdValue / q.inUsdValue)
  return 1
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export type ApiInstruction = {
  programId: string
  accounts: { pubkey: string; isWritable: boolean; isSigner: boolean }[]
  /** base64 */
  data: string
}

/** GET /swap/v2/build: raw instructions for a self-assembled, self-broadcast swap. */
export type BuildResponse = {
  inputMint: string
  outputMint: string
  inAmount: string
  outAmount: string
  otherAmountThreshold: string
  swapMode: string
  slippageBps: number
  priceImpactPct?: string
  routePlan: { percent: number; swapInfo: { label: string; inAmount: string; outAmount: string } }[]
  computeBudgetInstructions: ApiInstruction[]
  setupInstructions: ApiInstruction[]
  swapInstruction: ApiInstruction
  cleanupInstruction: ApiInstruction | null
  otherInstructions: ApiInstruction[]
  addressesByLookupTableAddress: Record<string, string[]> | null
  blockhashWithMetadata: { blockhash: number[]; lastValidBlockHeight: number }
  /** when we sent the request: the price is no older than this */
  askedAt: number
}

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
    const burst = Math.max(1, Math.min(10, Math.floor(o.rpm / 3)))
    // half the burst is kept for swaps someone is waiting to sign; portfolio quotes use the rest
    this.bucket = new TokenBucket(o.rpm, burst, Date.now, Math.floor(burst / 2))
  }

  /** Quote selling `amount` raw units of `inputMint` for `outputMint` (default USDC). null = no route. */
  quote(inputMint: string, amount: bigint, outputMint = USDC_MINT): Promise<Quote | null> {
    if (amount <= 0n) return Promise.resolve(null)
    const key = `jup:q:${inputMint}:${outputMint}:${amount}`
    return this.o.cache.wrap(key, 60_000, () => this.fetchQuote(inputMint, outputMint, amount))
  }

  /** Uncached quote: execution always re-quotes right before building. */
  freshQuote(inputMint: string, amount: bigint, outputMint = USDC_MINT): Promise<Quote | null> {
    return this.fetchQuote(inputMint, outputMint, amount, true)
  }

  /** Build swap instructions for `taker`. Throws with Jupiter's message on failure. */
  async build(p: {
    inputMint: string
    outputMint: string
    amount: bigint
    taker: string
    slippageBps: number
  }): Promise<BuildResponse> {
    const q = new URLSearchParams({
      inputMint: p.inputMint,
      outputMint: p.outputMint,
      amount: p.amount.toString(),
      taker: p.taker,
      slippageBps: String(p.slippageBps),
      computeUnitPricePercentile: 'high',
      blockhashSlotsToExpiry: '50', // ≈20 s: a stale quote cannot land on-chain
    })
    for (let attempt = 0; ; attempt++) {
      await this.bucket.take(true)
      const askedAt = Date.now()
      const headers: Record<string, string> = { accept: 'application/json' }
      if (this.o.apiKey) headers['x-api-key'] = this.o.apiKey
      const base = this.o.base.replace(/\/order$/, '')
      const res = await (this.o.fetchImpl ?? fetch)(`${base}/build?${q}`, {
        headers,
        signal: AbortSignal.timeout(12_000),
      })
      if (res.status === 429 && attempt < 3) {
        this.stats.rateLimited++
        await sleep(1500 * 2 ** attempt)
        continue
      }
      const body = (await res.json().catch(() => null)) as
        (BuildResponse & { error?: string; errorMessage?: string }) | null
      if (!res.ok || !body?.swapInstruction) {
        this.stats.fail++
        throw new Error(`jupiter_build_failed: ${body?.error ?? body?.errorMessage ?? res.status}`)
      }
      this.stats.ok++
      return { ...body, askedAt }
    }
  }

  private async fetchQuote(inputMint: string, outputMint: string, amount: bigint, urgent = false, attempt = 0): Promise<Quote | null> {
    await this.bucket.take(urgent)
    const url = `${this.o.base}/order?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}`
    const headers: Record<string, string> = { accept: 'application/json' }
    if (this.o.apiKey) headers['x-api-key'] = this.o.apiKey
    let res: Response
    try {
      res = await (this.o.fetchImpl ?? fetch)(url, { headers, signal: AbortSignal.timeout(10_000) })
    } catch (e) {
      if (attempt < 2) {
        await sleep(500 * 2 ** attempt)
        return this.fetchQuote(inputMint, outputMint, amount, urgent, attempt + 1)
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
        return this.fetchQuote(inputMint, outputMint, amount, urgent, attempt + 1)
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
      outAmount: body.outAmount,
      outUsd: outputMint === USDC_MINT ? Number(body.outAmount) / 1e6 : (body.outUsdValue ?? 0),
      impact: impactOf(body),
      route: (body.routePlan ?? []).map((r) => r.swapInfo?.label ?? '?'),
      quotedAt: Date.now(),
    }
  }
}
