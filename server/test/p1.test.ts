import { describe, expect, it } from 'vitest'
import { TokenBucket } from '../src/lib/token-bucket.js'
import { TieredCache } from '../src/lib/cache.js'
import { mergeHoldings, WSOL_MINT } from '../src/solana/rpc.js'
import { pickDeepest, CgPool, CgToken } from '../src/coingecko/onchain.js'
import { buildHoldings } from '../src/routes/wallet.js'

const acct = (mint: string, amount: string, decimals: number) => ({
  account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals, uiAmountString: String(Number(amount) / 10 ** decimals) } } } } },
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
    attributes: { address: addr, name: addr, reserve_in_usd: reserve, base_token_price_usd: null, quote_token_price_usd: null },
  })
  it('picks max reserve_in_usd', () => {
    expect(pickDeepest([pool('a', '10'), pool('b', '1000'), pool('c', null as unknown as string)], 'm')?.address).toBe('b')
    expect(pickDeepest([], 'm')).toBeNull()
  })
  it('flags unindexed tokens dark at $0 and weights the rest', () => {
    const meta = new Map<string, CgToken>([
      ['A', { id: 'solana_A', type: 'token', attributes: { address: 'A', name: 'Alpha', symbol: 'A', decimals: 6, image_url: null, coingecko_coin_id: null, price_usd: '2', total_reserve_in_usd: null, market_cap_usd: null, fdv_usd: null } }],
    ])
    const raw = [
      { mint: 'A', program: 'spl' as const, raw: '3000000', decimals: 6, uiAmount: 3, accounts: 1 },
      { mint: 'D', program: 'spl' as const, raw: '1', decimals: 6, uiAmount: 1e6, accounts: 1 },
    ]
    const deep = { address: 'p', name: 'A / USDC', dex: null, reserveUsd: 1000, volume24hUsd: 0, baseIsToken: true, url: '' }
    const rows = buildHoldings(raw, meta, new Map([['A', 2.5]]), new Map([['A', deep]]))
    expect(rows[0]).toMatchObject({ mint: 'A', priceUsd: 2.5, valueUsd: 7.5, liquidValueUsd: 7.5, weight: 1, dark: false, illiquid: false })
    expect(rows[1]).toMatchObject({ mint: 'D', priceUsd: 0, dark: true })
    expect(rows[1].warning).toMatch(/Not indexed/)
  })
  it('caps value at half the deepest pool reserve (mark to liquidity)', () => {
    const meta = new Map<string, CgToken>([
      ['S', { id: 'solana_S', type: 'token', attributes: { address: 'S', name: 'Spam', symbol: 'S', decimals: 6, image_url: null, coingecko_coin_id: null, price_usd: '1', total_reserve_in_usd: null, market_cap_usd: null, fdv_usd: null } }],
    ])
    const raw = [{ mint: 'S', program: 'spl' as const, raw: '0', decimals: 6, uiAmount: 1e6, accounts: 1 }]
    const pool = { address: 'p', name: 'S / SOL', dex: null, reserveUsd: 10_000, volume24hUsd: 0, baseIsToken: true, url: '' }
    const [r] = buildHoldings(raw, meta, new Map([['S', 1]]), new Map([['S', pool]]))
    expect(r).toMatchObject({ valueUsd: 1e6, liquidValueUsd: 5000, illiquid: true })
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
