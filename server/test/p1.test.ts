import { describe, expect, it } from 'vitest'
import { TokenBucket } from '../src/lib/token-bucket.js'
import { TieredCache } from '../src/lib/cache.js'
import { mergeHoldings, WSOL_MINT } from '../src/solana/rpc.js'
import { pickDeepest, CgPool, CgToken } from '../src/coingecko/onchain.js'
import { buildHoldings } from '../src/routes/wallet.js'

const acct = (mint: string, amount: string, decimals: number) => ({
  account: {
    data: {
      parsed: {
        info: { mint, tokenAmount: { amount, decimals, uiAmountString: String(Number(amount) / 10 ** decimals) } },
      },
    },
  },
})

describe('TokenBucket', () => {
  it('allows the burst, then refills at perMinute/60s', () => {
    let t = 0
    const b = new TokenBucket(600, 5, () => t)
    for (let i = 0; i < 5; i++) expect(b.tryTake()).toBe(true)
    expect(b.tryTake()).toBe(false)
    t += 100 // 600/min = 1 per 100ms
    expect(b.tryTake()).toBe(true)
    expect(b.tryTake()).toBe(false)
  })
})

describe('TieredCache', () => {
  it('dedupes concurrent misses and serves hits', async () => {
    const c = new TieredCache(':memory:')
    let calls = 0
    const f = async () => (++calls, 42)
    const [a, b] = await Promise.all([c.wrap('k', 1000, f), c.wrap('k', 1000, f)])
    expect([a, b, calls]).toEqual([42, 42, 1])
    expect(await c.wrap('k', 1000, f)).toBe(42)
    expect(calls).toBe(1)
  })
})

describe('mergeHoldings', () => {
  it('folds wSOL into native SOL, merges duplicate accounts, drops zero and NFTs', () => {
    const out = mergeHoldings(2e9, [
      { a: acct(WSOL_MINT, '500000000', 9), program: 'spl' },
      { a: acct('MintA', '100', 2), program: 'spl' },
      { a: acct('MintA', '50', 2), program: 'spl' },
      { a: acct('MintZ', '0', 6), program: 'spl' },
      { a: acct('Nft', '1', 0), program: 'spl' },
      { a: acct('X22', '1000000', 6), program: 'token2022' },
    ])
    const by = Object.fromEntries(out.map((h) => [h.mint, h]))
    expect(by[WSOL_MINT].uiAmount).toBe(2.5)
    expect(by.MintA.uiAmount).toBe(1.5)
    expect(by.X22.program).toBe('token2022')
    expect(by.MintZ).toBeUndefined()
    expect(by.Nft).toBeUndefined()
  })
})

describe('pickDeepest / buildHoldings', () => {
  const pool = (addr: string, reserve: string): CgPool => ({
    id: `solana_${addr}`,
    type: 'pool',
    attributes: {
      address: addr,
      name: addr,
      reserve_in_usd: reserve,
      base_token_price_usd: null,
      quote_token_price_usd: null,
    },
  })
  it('picks max reserve_in_usd', () => {
    expect(pickDeepest([pool('a', '10'), pool('b', '1000'), pool('c', null as unknown as string)], 'm')?.address).toBe(
      'b',
    )
    expect(pickDeepest([], 'm')).toBeNull()
  })
  it('flags unindexed tokens dark at $0 and weights the rest', () => {
    const meta = new Map<string, CgToken>([
      [
        'A',
        {
          id: 'solana_A',
          type: 'token',
          attributes: {
            address: 'A',
            name: 'Alpha',
            symbol: 'A',
            decimals: 6,
            image_url: null,
            coingecko_coin_id: null,
            price_usd: '2',
            total_reserve_in_usd: null,
            market_cap_usd: null,
            fdv_usd: null,
          },
        },
      ],
    ])
    const raw = [
      { mint: 'A', program: 'spl' as const, raw: '3000000', decimals: 6, uiAmount: 3, accounts: 1 },
      { mint: 'D', program: 'spl' as const, raw: '1', decimals: 6, uiAmount: 1e6, accounts: 1 },
    ]
    const deep = {
      address: 'p',
      name: 'A / USDC',
      dex: null,
      reserveUsd: 1_000_000,
      volume24hUsd: 0,
      baseIsToken: true,
      url: '',
    }
    const rows = buildHoldings(raw, meta, new Map([['A', 2.5]]), new Map([['A', deep]]))
    expect(rows[0]).toMatchObject({
      mint: 'A',
      priceUsd: 2.5,
      quotedUsd: 7.5,
      weight: 1,
      dark: false,
      illiquid: false,
      dust: false,
    })
    expect(rows[0].exitUsd).toBeCloseTo(7.5, 3)
    expect(rows[1]).toMatchObject({ mint: 'D', priceUsd: 0, dark: true, dust: true, weight: 0 })
    expect(rows[1].warning).toMatch(/Not indexed/)
  })
  it('values a position by CPMM exit against the deepest pool', () => {
    const meta = new Map<string, CgToken>([
      [
        'S',
        {
          id: 'solana_S',
          type: 'token',
          attributes: {
            address: 'S',
            name: 'Spam',
            symbol: 'S',
            decimals: 6,
            image_url: null,
            coingecko_coin_id: null,
            price_usd: '1',
            total_reserve_in_usd: null,
            market_cap_usd: null,
            fdv_usd: null,
          },
        },
      ],
    ])
    const raw = [{ mint: 'S', program: 'spl' as const, raw: '0', decimals: 6, uiAmount: 1e6, accounts: 1 }]
    const pool = {
      address: 'p',
      name: 'S / SOL',
      dex: null,
      reserveUsd: 10_000,
      volume24hUsd: 0,
      baseIsToken: true,
      url: '',
    }
    const [r] = buildHoldings(raw, meta, new Map([['S', 1]]), new Map([['S', pool]]))
    expect(r).toMatchObject({ quotedUsd: 1e6, illiquid: true, dust: false })
    expect(r.exitUsd).toBeCloseTo((5000 * 1e6) / (5000 + 1e6), 6)
  })
  it('prefers pools where the mint is the base token', () => {
    const p = (addr: string, reserve: string, base: string): CgPool => ({
      ...pool(addr, reserve),
      relationships: { base_token: { data: { id: `solana_${base}`, type: 'token' } } },
    })
    // junk "X / SOL" pool with a huge misreported reserve must lose to SOL / USDC
    expect(pickDeepest([p('junk', '2000000000', 'X'), p('solusdc', '50000000', 'SOL')], 'SOL')?.address).toBe('solusdc')
  })
})

describe('valuation', () => {
  it('cpmmExitUsd: Q·V/(Q+V) with Q = reserve/2', async () => {
    const { cpmmExitUsd } = await import('../src/portfolio/valuation.js')
    expect(cpmmExitUsd(100, 200)).toBe(50) // Q=100, V=100 → 50
    expect(cpmmExitUsd(1, 2e9)).toBeCloseTo(1, 6) // tiny vs deep pool → ~V
    expect(cpmmExitUsd(1e9, 2000)).toBeCloseTo(1000, 0) // huge vs shallow → ~Q
    expect(cpmmExitUsd(100, 0)).toBe(0)
  })
  it('illiquid below 90% of quoted; dust rules', async () => {
    const { isIlliquid, isDust } = await import('../src/portfolio/valuation.js')
    expect(isIlliquid(100, 90)).toBe(false)
    expect(isIlliquid(100, 89.9)).toBe(true)
    expect(isDust({ dark: true, exitUsd: 1e6, reserveUsd: 1e9 })).toBe(true)
    expect(isDust({ dark: false, exitUsd: 0.99, reserveUsd: 1e9 })).toBe(true)
    expect(isDust({ dark: false, exitUsd: 100, reserveUsd: 4_999 })).toBe(true)
    expect(isDust({ dark: false, exitUsd: 100, reserveUsd: 5_000 })).toBe(false)
  })
})

describe('TieredCache bounds', () => {
  it('prunes SQLite to the byte budget, dropping soonest-expiring first', () => {
    const c = new TieredCache(':memory:', { dbMaxBytes: 2_000 })
    for (let i = 0; i < 50; i++) c.set(`k${i}`, 'x'.repeat(100), 60_000 + i * 1000)
    const kept = c.prune()
    expect(kept).toBeLessThanOrEqual(2_000)
    expect(c.get('k49')).toBeDefined() // latest expiry survives
    c.close()
  })
  it('bounds the in-memory LRU by size', () => {
    const c = new TieredCache(null, { memMaxBytes: 1_000 })
    for (let i = 0; i < 50; i++) c.set(`k${i}`, 'y'.repeat(100), 60_000)
    expect(c.get('k0')).toBeUndefined()
    expect(c.get('k49')).toBeDefined()
  })
})
