import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { TieredCache } from '../lib/cache.js'
import { CoinGecko } from '../coingecko/client.js'
import { Jupiter, USDC_MINT } from '../jupiter/client.js'
import { deepestPool, tokensMulti } from '../coingecko/onchain.js'
import { computeDrift, loadRegistry, type Registry, simplePrices, usMarketOpen } from '../risk/xstock.js'
import { isPubkey, SolanaRpc, spendable, WSOL_MINT } from '../solana/rpc.js'
import { sliceCount, sliceRaw, TWAP_MAX_SLICE_IMPACT, type TwapSell } from '../twap/plan.js'
import { deviceOf } from '../lib/device.js'
import { buildAllowlist } from '../copilot/cards.js'
import {
  assemble,
  breaksCap,
  BLOCKHASH_SLOTS_TO_EXPIRY,
  driftBps,
  MAX_CU,
  MAX_INSTANT_IMPACT,
  MAX_QUOTE_AGE_MS,
  type Leg,
  planLegs,
  sellFrom,
  type Action,
  SOL_FEE_RESERVE_LAMPORTS,
  simFailure,
  slippageBps,
  toBase64,
} from '../execute/build.js'
import type { Catalog } from '../market/catalog.js'
import { ActivityLog } from '../store/activity.js'

const Pubkey = z.string().refine(isPubkey, 'invalid pubkey')
const BuildBody = z.object({
  owner: Pubkey,
  cardId: z.string().max(64).optional(),
  mode: z.enum(['instant', 'twap']),
  action: z.object({
    sells: z
      .array(z.object({ mint: Pubkey, pct: z.number().gt(0).lte(100) }))
      .min(1)
      .max(5),
    buys: z
      .array(z.object({ mint: Pubkey, weight: z.number().gt(0).lte(1) }))
      .min(1)
      .max(5),
  }),
})

const BuyBody = z.object({ owner: Pubkey, mint: Pubkey, usd: z.number().min(1).max(10_000) })

export type BuiltLeg = {
  inputMint: string
  outputMint: string
  inAmount: string
  outAmount: string
  minOutAmount: string
  impactBps: number
  slippageBps: number
  /** set when an xStock's gap to CoinGecko's price raised the slippage cap */
  driftBps?: number
  route: string[]
  quotedAt: number
  lastValidBlockHeight: number
  /** base64 unsigned v0 transaction; the wallet signs and sends it */
  tx: string
  /** compute units the trial run used, and the transaction's size in bytes once signed */
  cu: number
  bytes: number
}


export type BuildDeps = { rpc: SolanaRpc; jup?: Jupiter; cg: CoinGecko; cache: TieredCache }
export type BuildOutcome =
  | { ok: true; legs: BuiltLeg[]; errors: { inputMint: string; outputMint: string; error: string }[]; minContextSlot: number; expiresAt: number }
  | { ok: false; status: number; body: Record<string, unknown> }

/** Pool price vs CoinGecko price per xStock. Only widens slippage, so a failed lookup must not block the swap. */
async function driftOf(cg: CoinGecko, registry: Registry, mints: string[]): Promise<Map<string, number | null>> {
  const xs = [...new Set(mints)].filter((m) => registry.xstocks[m])
  if (!xs.length) return new Map()
  try {
    const [px, pools] = await Promise.all([
      simplePrices(cg, xs.map((m) => registry.xstocks[m].id)),
      Promise.all(xs.map((m) => deepestPool(cg, m))),
    ])
    const closed = !usMarketOpen()
    return new Map(
      xs.map((mint, i) => {
        const { id, symbol } = registry.xstocks[mint]
        const d = computeDrift({ mint, symbol, coinId: id, dexPriceUsd: pools[i]?.priceUsd ?? null }, px[id], closed)
        return [mint, d.drift]
      }),
    )
  } catch {
    return new Map()
  }
}

/**
 * Re-quote and build every leg of `action` for `owner` from live balances.
 * Shared by instant execution and TWAP slices (which pass absolute `raw` sell amounts).
 * `rehearse` also runs the finished transaction, not just the draft that sizes it.
 * `chosen` is a token the user picked to buy themselves; hedges stay inside the allowlist.
 */
export async function buildAction(deps: BuildDeps, owner: string, action: Action, maxImpact = MAX_INSTANT_IMPACT, chosen?: string, rehearse = false): Promise<BuildOutcome> {
  const jup = deps.jup
  if (!jup) return { ok: false, status: 503, body: { error: 'jupiter_unavailable' } }
  // buys must stay inside the allowlist even if the client edits the card
  const registry = await loadRegistry(deps.cg, deps.cache)
  const raw = await deps.rpc.holdings(owner)
  const allowed = new Set([...buildAllowlist(registry, raw).values()].map((a) => a.mint))
  const bad = action.buys.filter((b) => !allowed.has(b.mint) && b.mint !== chosen)
  if (bad.length) return { ok: false, status: 400, body: { error: 'buy_not_allowlisted', mints: bad.map((b) => b.mint) } }

  const balances = spendable(raw)
  if (chosen && action.sells.some((s) => s.raw != null && BigInt(s.raw) > (balances.get(s.mint) ?? 0n)))
    return { ok: false, status: 400, body: { error: 'insufficient_usdc' } }
  const { legs, skipped } = planLegs(action, balances)
  if (legs.length === 0) return { ok: false, status: 400, body: { error: 'nothing_to_execute', skipped } }

  const drift = await driftOf(deps.cg, registry, legs.flatMap((l) => [l.inputMint, l.outputMint]))
  const errors: { inputMint: string; outputMint: string; error: string }[] = [
    ...skipped.map((s) => ({ inputMint: s.mint, outputMint: '', error: s.reason })),
  ]
  let minContextSlot = 0
  // legs don't depend on each other; side by side, the first one is still fresh when the last is ready
  const buildLeg = async (leg: Leg): Promise<BuiltLeg | null> => {
    const fail = (error: string) => {
      errors.push({ inputMint: leg.inputMint, outputMint: leg.outputMint, error })
      return null
    }
    try {
      // 1. fresh quote right before building (never the cached one)
      const q = await jup.freshQuote(leg.inputMint, leg.amount, leg.outputMint)
      if (!q) {
        return fail('no_route')
      }
      if (q.impact > maxImpact) {
        return fail(`impact_${Math.round(q.impact * 10_000)}bps_use_twap`)
      }
      const gap = Math.max(...[leg.inputMint, leg.outputMint].map((m) => Math.abs(drift.get(m) ?? 0)))
      const slip = slippageBps(q.impact, gap)
      // 2. build with that slippage. The build prices the route again, so its life counts from here
      const b = sellFrom(
        await jup.build({ ...leg, amount: leg.amount, taker: owner, slippageBps: slip }),
        owner,
        raw.find((h) => h.mint === leg.inputMint),
      )
      if (Date.now() - q.quotedAt > MAX_QUOTE_AGE_MS) {
        return fail('quote_stale')
      }
      const broken = breaksCap(q.outAmount, b, slip)
      if (broken) {
        return fail(broken)
      }
      // 3. simulate at max CU to size the compute limit, then rebuild at 1.2×
      const simulate = (tx: string) =>
        deps.rpc.call<{
          context: { slot: number }
          value: { err: unknown; unitsConsumed?: number; logs?: string[] }
        }>('simulateTransaction', [
          tx,
          { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' },
        ])
      const sim = await simulate(toBase64(assemble(b, owner, MAX_CU)))
      if (sim.value.err) {
        return fail(simFailure(sim.value.err, sim.value.logs))
      }
      const cu = Math.min(MAX_CU, Math.ceil((sim.value.unitsConsumed ?? 400_000) * 1.2) + 10_000)
      const final = assemble(b, owner, cu)
      const tx = toBase64(final)
      let used = sim.value.unitsConsumed ?? 0
      if (rehearse) {
        const run = await simulate(tx)
        if (run.value.err) return fail(simFailure(run.value.err, run.value.logs))
        used = run.value.unitsConsumed ?? used
      }
      minContextSlot = Math.max(minContextSlot, sim.context.slot)
      return {
        inputMint: leg.inputMint,
        outputMint: leg.outputMint,
        inAmount: b.inAmount,
        outAmount: b.outAmount,
        minOutAmount: b.otherAmountThreshold,
        impactBps: Math.round(q.impact * 10_000),
        slippageBps: slip,
        ...(driftBps(gap) ? { driftBps: driftBps(gap) } : {}),
        route: b.routePlan.map((r) => r.swapInfo.label),
        quotedAt: b.askedAt,
        lastValidBlockHeight: b.blockhashWithMetadata.lastValidBlockHeight,
        tx,
        cu: used,
        bytes: final.serialize().length,
      }
    } catch (e) {
      const m = (e as Error).message
      return fail(/^jupiter_build_failed/.test(m) ? m.slice(0, 160) : 'upstream_error')
    }
  }
  const built = (await Promise.all(legs.map(buildLeg))).filter((l) => l != null)
  if (built.length === 0) return { ok: false, status: 422, body: { error: 'no_leg_built', errors } }
  const expiresAt = Math.min(...built.map((l) => l.quotedAt)) + MAX_QUOTE_AGE_MS
  if (Date.now() > expiresAt) {
    const { inputMint, outputMint } = built[0]
    return { ok: false, status: 422, body: { error: 'no_leg_built', errors: [{ inputMint, outputMint, error: 'quote_stale' }] } }
  }
  return { ok: true, legs: built, errors, minContextSlot, expiresAt }
}

export type TwapPlan =
  | { ok: true; sells: TwapSell[]; worst: number; slices: number }
  | { ok: false; status: number; body: Record<string, unknown> }

/** Freezes what a TWAP sells, from today's balance, and how many slices that needs. Stores nothing. */
export async function planTwap(deps: BuildDeps, owner: string, action: Action): Promise<TwapPlan> {
  const jup = deps.jup
  if (!jup) return { ok: false, status: 503, body: { error: 'jupiter_unavailable' } }
  const registry = await loadRegistry(deps.cg, deps.cache)
  const raw = await deps.rpc.holdings(owner)
  const allowed = new Set([...buildAllowlist(registry, raw).values()].map((a) => a.mint))
  if (action.buys.some((b) => !allowed.has(b.mint))) return { ok: false, status: 400, body: { error: 'buy_not_allowlisted' } }
  const balances = spendable(raw)
  const sells = action.sells
    .map((s) => {
      let bal = balances.get(s.mint) ?? 0n
      if (s.mint === WSOL_MINT) bal = bal > SOL_FEE_RESERVE_LAMPORTS ? bal - SOL_FEE_RESERVE_LAMPORTS : 0n
      return { mint: s.mint, totalRaw: ((bal * BigInt(Math.round(s.pct * 100))) / 10_000n).toString(), soldRaw: '0' }
    })
    .filter((s) => BigInt(s.totalRaw) > 0n)
  if (!sells.length) return { ok: false, status: 400, body: { error: 'nothing_to_sell' } }
  // slice count from the worst full-size impact across sells (cached quotes are fine for planning)
  let worst = 0
  for (const s of sells) {
    const q = await jup.quote(s.mint, BigInt(s.totalRaw)).catch(() => null)
    worst = Math.max(worst, q?.impact ?? 0.05)
  }
  return { ok: true, sells, worst, slices: sliceCount(worst) }
}

const SimulateBody = z
  .object({
    owner: Pubkey,
    mode: z.enum(['instant', 'twap']).default('instant'),
    action: BuildBody.shape.action.optional(),
    buy: BuyBody.omit({ owner: true }).optional(),
  })
  .refine((b) => !b.action !== !b.buy, 'action or buy')

export function executeRoutes(
  app: FastifyInstance,
  deps: { rpc: SolanaRpc; jup?: Jupiter; cg: CoinGecko; cache: TieredCache; activity: ActivityLog; catalog: Catalog; twapIntervalMs: number },
) {
  const decimalsOf = async (mints: string[]) => {
    // only for showing amounts on the confirm sheet, so a failure here must not block the swap
    const meta = await tokensMulti(deps.cg, mints).catch(() => null)
    return Object.fromEntries(mints.map((m) => [m, meta?.tokens.get(m)?.attributes.decimals ?? null]))
  }

  app.post('/execute/build', async (req, reply) => {
    const parsed = BuildBody.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues.slice(0, 5) })
    const { owner, action, mode, cardId } = parsed.data
    if (mode === 'twap') return reply.code(409).send({ error: 'use_twap_endpoint', endpoint: '/twap/create' })

    const mints = [...new Set([...action.sells, ...action.buys].map((x) => x.mint))]
    const [r, decimals] = await Promise.all([buildAction(deps, owner, action), decimalsOf(mints)])
    if (!r.ok) return reply.code(r.status).send(r.body)
    const { legs: built, errors, minContextSlot, expiresAt } = r
    deps.activity.add({
      owner,
      device: deviceOf(req),
      kind: 'built',
      cardId: cardId ?? null,
      detail: { legs: built.length, errors: errors.length },
    })
    return {
      owner,
      cardId: cardId ?? null,
      legs: built,
      decimals,
      errors,
      expiresAt,
      serverNow: Date.now(),
      minContextSlot,
      blockhashSlotsToExpiry: BLOCKHASH_SLOTS_TO_EXPIRY,
    }
  })

  /** Buy one listed asset with USDC. Same re-quote, impact cap and expiry as a hedge. */
  app.post('/execute/buy', async (req, reply) => {
    const p = BuyBody.safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'invalid_body', issues: p.error.issues.slice(0, 5) })
    const { owner, mint, usd } = p.data
    if (!(await deps.catalog.get(mint))) return reply.code(400).send({ error: 'asset_not_listed' })
    const action: Action = {
      sells: [{ mint: USDC_MINT, pct: 100, raw: String(Math.round(usd * 1e6)) }],
      buys: [{ mint, weight: 1 }],
    }
    const [r, decimals] = await Promise.all([
      buildAction(deps, owner, action, MAX_INSTANT_IMPACT, mint),
      decimalsOf([USDC_MINT, mint]),
    ])
    if (!r.ok) return reply.code(r.status).send(r.body)
    const { legs, errors, minContextSlot, expiresAt } = r
    deps.activity.add({ owner, device: deviceOf(req), kind: 'built', cardId: null, detail: { legs: legs.length, errors: errors.length } })
    return {
      owner,
      cardId: null,
      legs,
      decimals,
      errors,
      expiresAt,
      serverNow: Date.now(),
      minContextSlot,
      blockhashSlotsToExpiry: BLOCKHASH_SLOTS_TO_EXPIRY,
    }
  })

  /**
   * Build the exact transactions a card would need and run them against mainnet's current state. Works for any
   * address: nothing is signed, sent, stored or returned in a form that could be signed.
   */
  app.post('/execute/simulate', async (req, reply) => {
    const p = SimulateBody.safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'invalid_body', issues: p.error.issues.slice(0, 5) })
    const { owner, mode, buy } = p.data
    let action: Action
    let schedule: { slices: number; intervalMs: number } | null = null
    let maxImpact = MAX_INSTANT_IMPACT
    if (buy) {
      if (!(await deps.catalog.get(buy.mint))) return reply.code(400).send({ error: 'asset_not_listed' })
      action = {
        sells: [{ mint: USDC_MINT, pct: 100, raw: String(Math.round(buy.usd * 1e6)) }],
        buys: [{ mint: buy.mint, weight: 1 }],
      }
    } else if (mode === 'twap') {
      const plan = await planTwap(deps, owner, p.data.action!)
      if (!plan.ok) return reply.code(plan.status).send(plan.body)
      schedule = { slices: plan.slices, intervalMs: deps.twapIntervalMs }
      maxImpact = TWAP_MAX_SLICE_IMPACT
      action = {
        sells: plan.sells.map((s) => ({ mint: s.mint, pct: 100, raw: sliceRaw(s, plan.slices, 0).toString() })),
        buys: p.data.action!.buys,
      }
    } else action = p.data.action!
    const mints = [...new Set([...action.sells, ...action.buys].map((x) => x.mint))]
    const [r, decimals] = await Promise.all([
      buildAction(deps, owner, action, maxImpact, buy?.mint, true),
      decimalsOf(mints),
    ])
    if (!r.ok) return reply.code(r.status).send(r.body)
    return { owner, legs: r.legs.map(({ tx: _tx, ...leg }) => leg), errors: r.errors, decimals, schedule }
  })

  /** The app reports what the wallet sent; the server checks status on-chain. */
  const Report = z.object({
    owner: Pubkey,
    cardId: z.string().max(64).nullable().optional(),
    headline: z.string().max(120).optional(),
    signatures: z.array(z.string().min(32).max(100)).min(1).max(10),
  })
  app.post('/execute/report', async (req, reply) => {
    const p = Report.safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'invalid_body' })
    const st = await deps.rpc
      .call<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>('getSignatureStatuses', [
        p.data.signatures,
        { searchTransactionHistory: true },
      ])
      .catch(() => null)
    const statuses = p.data.signatures.map((sig, i) => {
      const s = st?.value[i]
      return { sig, status: !s ? 'pending' : s.err ? 'failed' : (s.confirmationStatus ?? 'processed') }
    })
    deps.activity.add({
      owner: p.data.owner,
      device: deviceOf(req),
      kind: 'executed',
      cardId: p.data.cardId ?? null,
      detail: { headline: p.data.headline, statuses },
    })
    return { statuses }
  })

  app.get<{ Params: { pubkey: string } }>('/wallet/:pubkey/activity', async (req, reply) => {
    if (!isPubkey(req.params.pubkey)) return reply.code(400).send({ error: 'invalid_pubkey' })
    return { items: deps.activity.list(req.params.pubkey, deviceOf(req), 100) }
  })
}
