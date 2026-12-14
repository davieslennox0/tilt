import Database from 'better-sqlite3'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { CoinGeckoError } from '../src/coingecko/client.js'
import { executeRoutes } from '../src/routes/execute.js'
import { breaksCap, cuPrice, simFailure, defaultAccount, sellFrom } from '../src/execute/build.js'
import { impactOf } from '../src/jupiter/client.js'
import { TieredCache } from '../src/lib/cache.js'
import { lastGood } from '../src/lib/last-good.js'
import { rateLimit } from '../src/lib/rate-limit.js'
import { TokenBucket } from '../src/lib/token-bucket.js'
import { lowersRisk, plain, ruleProposals, sanitize } from '../src/copilot/cards.js'
import { optional } from '../src/routes/market.js'
import { align, correlationMatrix, makeGrid } from '../src/risk/stats.js'
import { usMarketOpen } from '../src/risk/xstock.js'
import { mergeHoldings, spendable, TOKEN_2022_PROGRAM, WSOL_MINT } from '../src/solana/rpc.js'
import { ActivityLog } from '../src/store/activity.js'
import { TwapStore } from '../src/store/twap.js'

describe('swap guards', () => {
  it('refuses a build priced worse than the quote, or with a looser minimum than the cap', () => {
    expect(breaksCap('10000', { outAmount: '9990', otherAmountThreshold: '9960' }, 30)).toBeNull()
    expect(breaksCap('10000', { outAmount: '9900', otherAmountThreshold: '9870' }, 30)).toBe('price_moved')
    expect(breaksCap('10000', { outAmount: '10000', otherAmountThreshold: '9000' }, 30)).toBe('slippage_cap')
  })
  it('explains failed trial runs', () => {
    expect(simFailure('InsufficientFundsForFee')).toBe('insufficient_sol')
    expect(simFailure('AccountNotFound', null)).toBe('insufficient_sol')
    expect(simFailure('InvalidAccountForFee')).toBe('insufficient_sol')
    expect(simFailure({ InstructionError: [2, { Custom: 1 }] }, ['Transfer: insufficient lamports 1, need 2'])).toBe(
      'insufficient_sol',
    )
    expect(simFailure({ InstructionError: [4, { Custom: 6001 }] })).toBe('slippage_exceeded')
    expect(simFailure({ InstructionError: [4, { Custom: 60011 }] })).toMatch(/^simulation_failed/)
  })
  it('never reads a missing price impact as zero', () => {
    expect(impactOf({ priceImpactPct: '-0.002' })).toBe(0.002)
    expect(impactOf({ priceImpactPct: '0' })).toBe(0)
    expect(impactOf({ inUsdValue: 100, outUsdValue: 90 })).toBeCloseTo(0.1)
    expect(impactOf({})).toBe(1)
  })
  it('sells native SOL only, not wrapped', () => {
    const acc = { account: { data: { parsed: { info: { mint: WSOL_MINT, tokenAmount: { amount: '7', decimals: 9, uiAmountString: '0' } } } } } }
    const h = mergeHoldings(100, [{ a: acc, program: 'spl' }])
    expect(h[0].raw).toBe('107')
    expect(spendable(h).get(WSOL_MINT)).toBe(100n)
  })
  it('sells from the account that holds the token, when that is not the default one', () => {
    const owner = 'haqq6qnVBCZt97amh9VUFZRFCkD6NJxoYifacCuqqqq'
    const mint = '7bgbrrWufnVhng6odwrBqq2bmopCF1JjQcDTBqfWpump'
    const acc = (pubkey: string, amount: string, state = 'initialized') => ({
      a: { pubkey, account: { data: { parsed: { info: { mint, state, tokenAmount: { amount, decimals: 6, uiAmountString: '0' } } } } } },
      program: 'token2022' as const,
    })
    const std = defaultAccount(owner, mint, TOKEN_2022_PROGRAM)
    const [h] = mergeHoldings(0, [acc(std, '5'), acc('other', '9'), acc('locked', '50', 'frozen')])
    expect(h.raw).toBe('64')
    expect(spendable([h]).get(mint)).toBe(9n)
    const ix = (...keys: string[]) => ({ programId: 'p', data: '', accounts: keys.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true })) })
    const b = { swapInstruction: ix(owner, std, 'pool'), setupInstructions: [ix(std), ix('usdc')] }
    const out = sellFrom(b, owner, h)
    expect(out.swapInstruction.accounts.map((a) => a.pubkey)).toEqual([owner, 'other', 'pool'])
    expect(out.setupInstructions).toHaveLength(1)
    const [usual] = mergeHoldings(0, [acc(std, '5')])
    expect(sellFrom(b, owner, usual)).toBe(b)
    expect(spendable(mergeHoldings(0, [acc(std, '5', 'frozen')])).get(mint)).toBe(0n)
  })
})

describe('lastGood', () => {
  const cache = () => new TieredCache(null)
  it('serves the previous answer, marked stale, when the upstream fails or stalls', async () => {
    const c = cache()
    expect(await lastGood(c, 'k', async () => ({ a: 1 }))).toEqual({ a: 1 })
    expect(await lastGood(c, 'k', () => Promise.reject(new Error('down')))).toEqual({ a: 1, stale: true })
    expect(await lastGood(c, 'k', () => new Promise<never>(() => {}), 10)).toEqual({ a: 1, stale: true })
  })
  it('fails without a previous answer, and never hides a plan-gated endpoint', async () => {
    const c = cache()
    await expect(lastGood(c, 'k', () => Promise.reject(new Error('down')))).rejects.toThrow('down')
    await lastGood(c, 'k', async () => ({ a: 1 }))
    const gated = new CoinGeckoError('x', 403, 'ping', true)
    await expect(lastGood(c, 'k', () => Promise.reject(gated))).rejects.toBe(gated)
  })
})

it('limits requests per address, builds more tightly', async () => {
  const app = Fastify()
  rateLimit(app, { all: 4, heavy: 2 }, false)
  app.get('/prices', async () => ({}))
  app.post('/execute/build', async () => ({}))
  const build = () => app.inject({ method: 'POST', url: '/execute/build' })
  expect([(await build()).statusCode, (await build()).statusCode, (await build()).statusCode]).toEqual([200, 200, 429])
  expect((await app.inject('/prices')).statusCode).toBe(200)
  const last = await app.inject('/prices')
  expect(last.statusCode).toBe(429)
  expect(Number(last.headers['retry-after'])).toBeGreaterThan(0)
  expect((await app.inject({ url: '/prices', remoteAddress: '10.0.0.9' })).statusCode).toBe(200)
})

it('keeps plans and activity private to the device that made them', () => {
  const db = new Database(':memory:')
  const twaps = new TwapStore(db)
  const plan = { owner: 'w', cardId: null, headline: 'h', sells: [], buys: [], slices: 3, intervalMs: 1, nextAt: 0, pushToken: null }
  twaps.create({ ...plan, device: 'mine' })
  expect(twaps.list('w', 'mine')).toHaveLength(1)
  expect(twaps.list('w', 'other')).toHaveLength(0)
  expect(new TwapStore(db).list('w', 'mine')).toHaveLength(1) // reopening an existing table
  const log = new ActivityLog(db)
  log.add({ owner: 'w', device: 'other', kind: 'executed', cardId: null, detail: { headline: 'spam' } })
  log.add({ owner: 'w', kind: 'alert', cardId: null, detail: {} })
  expect(log.list('w', 'mine').map((x) => x.kind)).toEqual(['alert'])
})

it('counts returns the 5 sigma limit pulled in', () => {
  const grid = makeGrid(60 * 40, 60, 40)
  const bars = grid.map((t, i) => {
    const c = 100 + (i % 2) * 0.1 + (i === 20 ? 50 : 0)
    return { t, o: c, h: c, l: c, c, v: 1 }
  })
  expect(align(bars, grid, 60).clipped).toBe(2)
  expect(align(bars.filter((_, i) => i !== 20), grid, 60).clipped).toBe(0)
})

it('keeps the US market closed on NYSE holidays', () => {
  expect(usMarketOpen(new Date('2026-12-24T16:00:00Z'))).toBe(true)
  expect(usMarketOpen(new Date('2026-12-25T16:00:00Z'))).toBe(false)
  expect(usMarketOpen(new Date('2026-12-14T09:45:00Z'))).toBe(false)
  expect(usMarketOpen(new Date('2026-12-14T14:31:00Z'))).toBe(true)
})

it('pays a real but bounded priority fee', () => {
  expect(cuPrice(1_000n, 400_000)).toBe(100_000n)
  expect(cuPrice(500_000n, 400_000)).toBe(500_000n)
  expect((cuPrice(10n ** 12n, 400_000) * 400_000n) / 1_000_000n).toBeLessThanOrEqual(2_000_000n)
})

it('swaps go ahead of background quotes and have tokens kept for them', async () => {
  let t = 0
  const b = new TokenBucket(60, 4, () => t, 2)
  expect([b.tryTake(), b.tryTake(), b.tryTake()]).toEqual([true, true, false])
  expect([b.tryTake(true), b.tryTake(true), b.tryTake(true)]).toEqual([true, true, false])
  const order: string[] = []
  const slow = b.take().then(() => order.push('background'))
  const fast = b.take(true).then(() => order.push('swap'))
  t = 10_000
  await Promise.all([slow, fast])
  expect(order).toEqual(['swap', 'background'])
})

it('counts failed lookups, so a half-empty map is never served as fresh', async () => {
  let missed = 0
  expect(await optional(Promise.reject(new Error('down')), null, () => missed++)).toBeNull()
  expect(await optional(Promise.resolve(1), null, () => missed++)).toBe(1)
  expect(missed).toBe(1)
})

it('shows model text without field names or asset ids', () => {
  const r = { assets: [{ symbol: 'SOL' }] } as never
  expect(plain('A1 drives hhi 0.73; safe_sell_pct_of_position is 100, liquidity_health low', r)).toBe(
    'SOL drives concentration 0.73; safe sell size (%) is 100, liquidity health low',
  )
})

it('a simulation needs an address and exactly one of a card or a purchase', async () => {
  const app = Fastify()
  executeRoutes(app, {} as never)
  const owner = '8hEfZqTvub16bkKbYEqkVtav5V9k26qptBNNVFAJGWue'
  const mint = 'So11111111111111111111111111111111111111112'
  const action = { sells: [{ mint, pct: 10 }], buys: [{ mint, weight: 1 }] }
  const buy = { mint, usd: 5 }
  for (const body of [{ owner }, { owner, action, buy }, { owner: 'nope', action }, { owner, buy: { mint, usd: 1e9 } }]) {
    const r = await app.inject({ method: 'POST', url: '/execute/simulate', payload: body })
    expect(r.statusCode).toBe(400)
  }
})

it('a card title only names trades the card makes', () => {
  const r = { assets: [{ symbol: 'SPYx', mint: 'M1' }] } as never
  const allow = new Map([
    ['USDC', { mint: 'U', symbol: 'USDC', kind: 'usd' }],
    ['GOLD', { mint: 'G', symbol: 'PAXG', kind: 'gold' }],
  ]) as never
  const card = (asset: string) =>
    sanitize(
      {
        headline: 'Trim SPYx by 30% into USDC & PAXG',
        why: '',
        mode: 'instant',
        sells: [{ asset: 'A1', pct: 30 }],
        buys: [
          { asset: 'USDC', weight: 0.5 },
          { asset, weight: 0.5 },
        ],
      },
      r,
      allow,
    )
  expect(card('paxg')?.buys.map((b) => b.key)).toEqual(['USDC', 'GOLD'])
  expect(card('paxg')?.headline).toBe('Trim SPYx by 30% into USDC & PAXG')
  expect(card('DOGE')?.headline).toBe('Trim SPYx by 30% into USDC')
})

it('rules also point at a small holding that carries most of the risk', () => {
  const asset = (mint: string, symbol: string, weight: number, volAnn: number) => ({ mint, symbol, weight, volAnn, liquidity: { score: 90, impact: 0 } })
  const r = {
    assets: [asset('a', 'SOL', 0.7, 0.4), asset('b', 'WILD', 0.15, 8), asset('c', 'CALM', 0.15, 0.3)],
    matrix: { ids: ['a', 'b', 'c'], rho: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] },
  }
  const titles = ruleProposals(r as never, new Map() as never).map((p) => p.headline)
  expect(titles).toContain('Trim WILD by 50% into USDC')
  expect(lowersRisk({ est_vol_reduction_pct: -0.4 })).toBe(false)
  expect(lowersRisk({ est_vol_reduction_pct: 5 })).toBe(true)
})

describe('portfolio vol with a barely traded asset', () => {
  it('ignores covariance measured on too few shared bars', () => {
    const r = (f: (i: number) => number | null) => Array.from({ length: 60 }, (_, i) => f(i))
    const a = r((i) => Math.sin(i) / 100)
    const thin = r((i) => (i < 50 ? null : -Math.sin(i)))
    const series = new Map([
      ['A', { returns: a }],
      ['B', { returns: r((i) => Math.sin(i) / 50) }],
      ['THIN', { returns: thin }],
    ]) as unknown as Parameters<typeof correlationMatrix>[1]
    const m = correlationMatrix(['A', 'B', 'THIN'], series)
    expect(m.cov[0][2]).toBe(0)
    expect(m.rho[0][2]).toBeCloseTo(-1)
    expect(m.cov[2][2]).toBeGreaterThan(0)
    expect(m.cov[0][1]).toBeGreaterThan(0)
  })
})
