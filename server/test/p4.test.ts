import { describe, expect, it } from 'vitest'
import { Keypair, SystemProgram, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
import { z } from 'zod'
import type { RiskResult, AssetRisk } from '../src/routes/risk.js'
import { CBBTC_MINT } from '../src/routes/risk.js'
import { USDC_MINT, type BuildResponse } from '../src/jupiter/client.js'
import { WSOL_MINT } from '../src/solana/rpc.js'
import { buildAllowlist, Card, enrich, projectVol, ruleProposals, sanitize, summarize } from '../src/copilot/cards.js'
import { assemble, planLegs, slippageBps, SOL_FEE_RESERVE_LAMPORTS, toBase64 } from '../src/execute/build.js'
import { Cerebras } from '../src/llm/cerebras.js'

const BAR = 900
const k = Math.sqrt(BAR / (365 * 24 * 3600))
const MEME = 'MEMEmint1111111111111111111111111111111111'
const DOG = 'DOGmint11111111111111111111111111111111111'

function asset(mint: string, symbol: string, weight: number, volAnn: number, score = 80, impact = 0.01): AssetRisk {
  return {
    mint,
    symbol,
    weight,
    exitUsd: weight * 10_000,
    quotedUsd: weight * 10_000,
    vol: volAnn * k,
    volAnn,
    momentum: 1,
    observed: 96,
    lowConfidence: false,
    liquidity: {
      score,
      components: { impact: null, depth: null, cliff: null, velocity: null } as never,
      impact,
      impactSource: 'cpmm',
      reserveUsd: 1_000_000,
      reserveChange: { '5m': null, '1h': -0.02, '24h': null, '7d': null },
      safeMax: { usd: 5000, units: 0, source: 'cpmm', quotes: 0 },
    },
    pool: null,
    rawAmount: '1000000000',
    decimals: 6,
  }
}

function risk(assets: AssetRisk[], rho: number[][]): RiskResult {
  const ids = [...assets.map((a) => a.mint), 'SOL', 'BTC']
  const n = ids.length
  const vols = [...assets.map((a) => a.vol!), 0.6 * k, 0.5 * k]
  const R = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : (rho[i]?.[j] ?? 0))))
  return {
    owner: 'x',
    tf: '24h',
    label: '24h',
    barSeconds: BAR,
    samples: 96,
    computedAt: '',
    totals: { quotedUsd: 10_000, exitUsd: 10_000 },
    dust: { count: 0, dark: 0, quotedUsd: 0, exitUsd: 0 },
    other: { count: 0, exitUsd: 0, weight: 0 },
    assets,
    benchmarks: [],
    matrix: {
      ids,
      rho: R,
      cov: R.map((row, i) => row.map((p, j) => p * vols[i] * vols[j])),
      n: [],
      minConfidentSamples: 30,
    },
    portfolio: { betaToSol: 1.2, betaSamples: 96, vol: null, volAnn: 1, hhi: 0.5, effectiveN: 2 },
    xstocks: [],
    marketClosed: false,
  }
}

const registry = { byMint: { [CBBTC_MINT]: 'coinbase-wrapped-btc' }, xstocks: {} }

describe('copilot', () => {
  const r = risk(
    [asset(MEME, 'MEME', 0.6, 3, 30, 0.2), asset(DOG, 'DOG', 0.25, 2.5), asset(USDC_MINT, 'USDC', 0.15, 0)],
    [
      [1, 0.9],
      [0.9, 1],
    ],
  )
  const allow = buildAllowlist(registry, r.assets)

  it('summary sent to the LLM carries no mints, owner or USD', () => {
    const s = JSON.stringify(summarize(r))
    expect(s).not.toContain(MEME)
    expect(s).not.toContain('owner')
    expect(s).not.toContain('Usd')
    expect(s).toContain('"A1"')
  })

  it('sanitize drops unknown assets, non-allowlisted buys, and normalises weights', () => {
    const s = sanitize(
      {
        headline: 'x',
        why: 'y',
        mode: 'instant',
        sells: [
          { asset: 'A1', pct: 40 },
          { asset: 'A9', pct: 50 },
          { asset: 'A2', pct: 0 },
        ],
        buys: [
          { asset: 'usdc', weight: 3 },
          { asset: 'CBBTC', weight: 1 },
          { asset: 'SCAMCOIN', weight: 5 },
        ],
      },
      r,
      allow,
    )!
    expect(s.sells).toEqual([{ i: 0, pct: 40 }])
    expect(s.buys).toEqual([
      { key: 'USDC', weight: 0.75 },
      { key: 'CBBTC', weight: 0.25 },
    ])
  })

  it('sanitize rejects a card that only sells a stable into USDC', () => {
    expect(
      sanitize(
        {
          headline: 'x',
          why: 'y',
          mode: 'instant',
          sells: [{ asset: 'A3', pct: 50 }],
          buys: [{ asset: 'USDC', weight: 1 }],
        },
        r,
        allow,
      ),
    ).toBeNull()
  })

  it('selling the volatile asset into USDC lowers projected vol', () => {
    const pv = projectVol(r, [{ i: 0, pct: 50 }], [{ mint: USDC_MINT, kind: 'usd', weight: 1 }])
    expect(pv.after).toBeLessThan(pv.before)
    expect(pv.before).toBeGreaterThan(1) // ~200%+ ann.
  })

  it('rules find concentration, thin liquidity and correlation; enrich forces twap on high impact', async () => {
    const props = ruleProposals(r, allow)
    expect(props[0].headline).toMatch(/Trim MEME/)
    const s = sanitize(props[0], r, allow)!
    const card = await enrich(s, r, allow, async () => ({ impact: 0.05, outUsd: 1 }), 'rules')
    expect(() => Card.parse(card)).not.toThrow()
    expect(card.mode).toBe('twap')
    expect(card.est_impact_bps).toBe(500)
    expect(card.est_vol_reduction_pct).toBeGreaterThan(0)
    expect(card.action.buys.every((b) => [USDC_MINT, CBBTC_MINT].includes(b.mint))).toBe(true)
  })
})

describe('execute', () => {
  it('slippage = clamp(impact_bps × 1.5, 30, 300)', () => {
    expect(slippageBps(0)).toBe(30)
    expect(slippageBps(0.005)).toBe(75)
    expect(slippageBps(0.5)).toBe(300)
  })

  it('an xStock more than 0.5% off its CoinGecko price gets the gap added, still capped at 300', () => {
    expect(slippageBps(0, 0.004)).toBe(30)
    expect(slippageBps(0, 0.01)).toBe(130)
    expect(slippageBps(0, -0.01)).toBe(130)
    expect(slippageBps(0.01, 0.2)).toBe(300)
  })

  it('plans legs from live balances, splits by weight, keeps a SOL fee reserve', () => {
    const bal = new Map([
      [WSOL_MINT, 1_000_000_000n],
      [MEME, 1000n],
    ])
    const { legs, skipped } = planLegs(
      {
        sells: [
          { mint: WSOL_MINT, pct: 100 },
          { mint: MEME, pct: 50 },
          { mint: DOG, pct: 10 },
        ],
        buys: [
          { mint: USDC_MINT, weight: 0.75 },
          { mint: CBBTC_MINT, weight: 0.25 },
        ],
      },
      bal,
    )
    const sol = legs.filter((l) => l.inputMint === WSOL_MINT)
    expect(sol.reduce((s, l) => s + l.amount, 0n)).toBe(1_000_000_000n - SOL_FEE_RESERVE_LAMPORTS)
    const meme = legs.filter((l) => l.inputMint === MEME)
    expect(meme.map((l) => l.amount)).toEqual([375n, 125n])
    expect(skipped).toEqual([{ mint: DOG, reason: 'no_balance' }])
  })

  it('assembles an unsigned v0 tx from a /build response', () => {
    const payer = Keypair.generate().publicKey
    const to = Keypair.generate().publicKey
    const ix = SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: 1 })
    const api = {
      programId: ix.programId.toBase58(),
      accounts: ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })),
      data: Buffer.from(ix.data).toString('base64'),
    }
    const b = {
      computeBudgetInstructions: [],
      setupInstructions: [],
      swapInstruction: api,
      cleanupInstruction: null,
      otherInstructions: [],
      addressesByLookupTableAddress: {},
      blockhashWithMetadata: {
        blockhash: [...bs58.decode(Keypair.generate().publicKey.toBase58())],
        lastValidBlockHeight: 1,
      },
    } as unknown as BuildResponse
    const tx = assemble(b, payer.toBase58(), 200_000)
    const back = VersionedTransaction.deserialize(Buffer.from(toBase64(tx), 'base64'))
    expect(back.message.staticAccountKeys[0].toBase58()).toBe(payer.toBase58())
    expect(back.message.compiledInstructions.length).toBe(3) // CU limit + CU price + transfer
  })
})

describe('cerebras client', () => {
  const schema = z.object({ a: z.number() })
  const fake = (bodies: unknown[]) => {
    let i = 0
    return (async () =>
      new Response(JSON.stringify(bodies[Math.min(i++, bodies.length - 1)]), {
        status: 200,
      })) as unknown as typeof fetch
  }
  const reply = (content: string, finish = 'stop') => ({ choices: [{ finish_reason: finish, message: { content } }] })

  it('parses and validates strict JSON', async () => {
    const c = new Cerebras({ apiKey: 'k', model: 'm', fetchImpl: fake([reply('{"a":1}')]) })
    expect(await c.json({ system: '', user: '', name: 'n', schema: {}, validate: schema })).toEqual({ a: 1 })
  })

  it('retries invalid JSON / failed validation, then succeeds', async () => {
    const c = new Cerebras({
      apiKey: 'k',
      model: 'm',
      fetchImpl: fake([reply('nope'), reply('{"a":"x"}'), reply('{"a":2}')]),
    })
    expect(await c.json({ system: '', user: '', name: 'n', schema: {}, validate: schema })).toEqual({ a: 2 })
    expect(c.stats.invalid).toBe(2)
  })

  it('gives up after three bad attempts', async () => {
    const c = new Cerebras({ apiKey: 'k', model: 'm', fetchImpl: fake([reply('{"a":1', 'length')]) })
    await expect(c.json({ system: '', user: '', name: 'n', schema: {}, validate: schema })).rejects.toThrow(/truncated/)
  })
})
