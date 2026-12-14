import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { RiskResult } from '../routes/risk.js'
import { CBBTC_MINT } from '../routes/risk.js'
import type { Registry } from '../risk/xstock.js'
import { cpmmImpact } from '../risk/liquidity.js'
import { SECONDS_PER_YEAR, STABLE_MINTS } from '../risk/stats.js'
import { USDC_MINT } from '../jupiter/client.js'

// ---------------------------------------------------------------------------------
// Public card shape (spec) + server-computed extras
// ---------------------------------------------------------------------------------

export const Card = z.object({
  id: z.string(),
  headline: z.string(),
  why: z.string(),
  action: z.object({
    sells: z.array(z.object({ mint: z.string(), pct: z.number().gt(0).lte(100) })).min(1),
    buys: z.array(z.object({ mint: z.string(), weight: z.number().gt(0).lte(1) })).min(1),
  }),
  mode: z.enum(['instant', 'twap']),
  est_impact_bps: z.number().int().nonnegative(),
  est_vol_reduction_pct: z.number(),
})
export type Card = z.infer<typeof Card> & {
  source: 'llm' | 'rules'
  /** display helpers (not part of the action) */
  legs: {
    sells: { mint: string; symbol: string; pct: number; usd: number }[]
    buys: { mint: string; symbol: string; weight: number }[]
  }
  projectedVolAnn: { before: number | null; after: number | null }
}

/** Every buy must land in one of these. Gold and a few broad xStocks come from the CoinGecko registry. */
export type Allowlist = Map<string, { mint: string; symbol: string; kind: 'usd' | 'btc' | 'gold' | 'xstock' }>

const GOLD_COIN_IDS = ['tether-gold', 'pax-gold']
const BROAD_XSTOCKS = ['SPYx', 'QQQx', 'GLDx', 'TBLLx', 'IEMGx', 'VTIx']

/** Keyed by the short id the LLM sees (USDC, CBBTC, GOLD, SPYx, …), never by mint. */
export function buildAllowlist(registry: Registry, held: { mint: string }[]): Allowlist {
  const out: Allowlist = new Map()
  out.set('USDC', { mint: USDC_MINT, symbol: 'USDC', kind: 'usd' })
  out.set('CBBTC', { mint: CBBTC_MINT, symbol: 'cbBTC', kind: 'btc' })
  for (const [mint, id] of Object.entries(registry.byMint)) {
    if (GOLD_COIN_IDS.includes(id) && !out.has('GOLD'))
      out.set('GOLD', { mint, symbol: id === 'pax-gold' ? 'PAXG' : 'XAUt', kind: 'gold' })
  }
  const heldMints = new Set(held.map((h) => h.mint))
  for (const [mint, x] of Object.entries(registry.xstocks)) {
    if (BROAD_XSTOCKS.includes(x.symbol) || heldMints.has(mint)) {
      out.set(x.symbol, { mint, symbol: x.symbol, kind: x.symbol === 'GLDx' ? 'gold' : 'xstock' })
    }
  }
  return out
}

// ---------------------------------------------------------------------------------
// Anonymised summary: what the LLM sees. No wallet address, no mints, no USD sizes.
// ---------------------------------------------------------------------------------

export function summarize(r: RiskResult) {
  const ids = r.assets.map((_, i) => `A${i + 1}`)
  const rho = (a: string, b: string) => {
    const i = r.matrix.ids.indexOf(a)
    const j = r.matrix.ids.indexOf(b)
    return i < 0 || j < 0 ? null : (r.matrix.rho[i]?.[j] ?? null)
  }
  const pairs: { a: string; b: string; rho: number }[] = []
  for (let i = 0; i < r.assets.length; i++)
    for (let j = i + 1; j < r.assets.length; j++) {
      const v = rho(r.assets[i].mint, r.assets[j].mint)
      if (v != null && Math.abs(v) > 0.5) pairs.push({ a: ids[i], b: ids[j], rho: round(v, 2) })
    }
  const drift = new Map(r.xstocks.map((x) => [x.mint, x]))
  return {
    window: r.label,
    portfolio: {
      vol_annual_pct: pct(r.portfolio.volAnn),
      beta_to_sol: r.portfolio.betaToSol == null ? null : round(r.portfolio.betaToSol, 2),
      hhi: round(r.portfolio.hhi, 3),
      effective_positions: round(r.portfolio.effectiveN, 1),
      untracked_weight_pct: pct(r.other.weight),
    },
    assets: r.assets.map((a, i) => ({
      id: ids[i],
      symbol: a.symbol,
      stable: STABLE_MINTS.has(a.mint),
      weight_pct: pct(a.weight),
      vol_annual_pct: pct(a.volAnn),
      rho_to_sol: rho(a.mint, 'SOL') == null ? null : round(rho(a.mint, 'SOL')!, 2),
      volume_momentum: a.momentum == null ? null : round(a.momentum, 2),
      liquidity_health: a.liquidity.score,
      full_exit_impact_pct: pct(a.liquidity.impact),
      reserve_change_1h_pct: pct(a.liquidity.reserveChange['1h']),
      safe_sell_pct_of_position:
        a.exitUsd > 0 ? Math.min(100, Math.round((a.liquidity.safeMax.usd / a.exitUsd) * 100)) : null,
      low_confidence: a.lowConfidence,
      xstock_drift_pct: drift.has(a.mint) ? pct(drift.get(a.mint)!.drift, 2) : undefined,
    })),
    correlated_pairs: pairs,
  }
}

const pct = (x: number | null | undefined, d = 1) => (x == null ? null : round(x * 100, d))
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d

// ---------------------------------------------------------------------------------
// LLM contract
// ---------------------------------------------------------------------------------

/** Strict-mode JSON schema (no min/max/pattern: ranges are enforced after parsing). */
export const LLM_SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          headline: { type: 'string' },
          why: { type: 'string' },
          sells: {
            type: 'array',
            items: {
              type: 'object',
              properties: { asset: { type: 'string' }, pct: { type: 'number' } },
              required: ['asset', 'pct'],
              additionalProperties: false,
            },
          },
          buys: {
            type: 'array',
            items: {
              type: 'object',
              properties: { asset: { type: 'string' }, weight: { type: 'number' } },
              required: ['asset', 'weight'],
              additionalProperties: false,
            },
          },
          mode: { type: 'string', enum: ['instant', 'twap'] },
        },
        required: ['headline', 'why', 'sells', 'buys', 'mode'],
        additionalProperties: false,
      },
    },
  },
  required: ['cards'],
  additionalProperties: false,
} as const

export const LlmCards = z.object({
  cards: z.array(
    z.object({
      headline: z.string(),
      why: z.string(),
      sells: z.array(z.object({ asset: z.string(), pct: z.number() })),
      buys: z.array(z.object({ asset: z.string(), weight: z.number() })),
      mode: z.enum(['instant', 'twap']),
    }),
  ),
})
export type LlmCards = z.infer<typeof LlmCards>
export type Proposal = LlmCards['cards'][number]

export const SYSTEM_PROMPT = `You are Tilt's risk copilot for a Solana portfolio. You receive anonymised risk metrics and propose up to 3 hedge cards that reduce risk without gutting the portfolio.

Each card is one concrete rebalance:
- sells: one or two assets from the "assets" list, by id (A1, A2, ...), with pct = percent of that position to sell (1-100).
- buys: one or two, only from the allowed buy list, by its id, with weight = share of the proceeds (weights sum to 1).
- mode: "twap" when a sell is larger than safe_sell_pct_of_position or liquidity_health is below 40; otherwise "instant".

- numbers: every figure in headline and why must be copied from the data or be a pct you chose. Never calculate new ones, such as a weight after the trade.
Priorities: concentration (one asset with a large weight), illiquid or draining positions (low liquidity_health, negative reserve_change_1h_pct), clusters of highly correlated volatile assets, and xStock drift. Never sell stablecoins into USDC. Prefer partial trims over full exits. If the portfolio is already defensive, return fewer cards or none.

headline: at most 60 characters, imperative ("Trim BONK by 40% into USDC").
why: one or two sentences, at most 160 characters, citing the numbers that justify it, in plain words for someone new to trading. Use symbols, never ids or field names from the data (no underscores, no "HHI"). No advice disclaimers.`

/** `focus` is the one asset the user is looking at; the answer is then a single card about it. */
export function userPrompt(summary: ReturnType<typeof summarize>, allow: Allowlist, focus?: number) {
  return JSON.stringify({
    ...(focus == null
      ? {}
      : { request: `Return exactly one card. Its only sell must be A${focus + 1}, the asset the user wants to hedge.` }),
    metrics: summary,
    allowed_buys: [...allow.entries()].map(([id, a]) => ({ id, symbol: a.symbol, kind: a.kind })),
  })
}

// ---------------------------------------------------------------------------------
// Sanitise + enrich (server is the source of truth for sizes, impact and vol)
// ---------------------------------------------------------------------------------

export type QuoteFn = (mint: string, raw: bigint) => Promise<{ impact: number; outUsd: number } | null>

/** Tokens on each side of a card; every sell is paired with every buy. */
export const MAX_SIDE = 2

const PLAIN: [RegExp, string][] = [
  [/safe_sell_pct_of_position/gi, 'safe sell size (%)'],
  [/full_exit_impact_pct/gi, 'full exit impact (%)'],
  [/reserve_change_1h_pct/gi, '1h pool change (%)'],
  [/vol_annual_pct/gi, 'volatility (%)'],
  [/(untracked_)?weight_pct/gi, 'weight (%)'],
  [/xstock_drift_pct/gi, 'stock drift (%)'],
  [/rho_to_sol/gi, 'correlation to SOL'],
  [/\bhhi\b/gi, 'concentration'],
]

/** Model text in words a user knows: no metric field names, and symbols instead of asset ids. */
export function plain(text: string, r: Pick<RiskResult, 'assets'>): string {
  let t = text.trim()
  for (const [from, to] of PLAIN) t = t.replace(from, to)
  t = t.replace(/\bA(\d+)\b/g, (id, n) => r.assets[Number(n) - 1]?.symbol ?? id)
  return t.replace(/([a-z0-9])_(?=[a-z0-9])/gi, '$1 ')
}

/** Turn model output (ids) into a validated action (mints). Returns null if nothing executable is left. */
export function sanitize(
  p: Proposal,
  r: RiskResult,
  allow: Allowlist,
): {
  headline: string
  why: string
  mode: 'instant' | 'twap'
  sells: { i: number; pct: number }[]
  buys: { key: string; weight: number }[]
} | null {
  const sells = new Map<number, number>()
  for (const s of p.sells) {
    const m = /^A(\d+)$/.exec(s.asset.trim())
    const i = m ? Number(m[1]) - 1 : -1
    if (i < 0 || i >= r.assets.length || !(s.pct > 0)) continue
    sells.set(i, Math.min(100, (sells.get(i) ?? 0) + s.pct))
  }
  const soldMints = new Set([...sells.keys()].map((i) => r.assets[i].mint))
  const buys = new Map<string, number>()
  for (const b of p.buys) {
    const name = b.asset.trim().toLowerCase()
    // the model sometimes answers with the symbol instead of the id
    const key = [...allow].find(([k, v]) => k.toLowerCase() === name || v.symbol.toLowerCase() === name)?.[0]
    if (!key || !(b.weight > 0) || soldMints.has(allow.get(key)!.mint)) continue
    buys.set(key, (buys.get(key) ?? 0) + b.weight)
  }
  if (buys.size === 0) buys.set('USDC', 1)
  // a stable sold only into USDC is a no-op
  for (const i of [...sells.keys()]) {
    if (STABLE_MINTS.has(r.assets[i].mint) && buys.size === 1 && buys.has('USDC')) sells.delete(i)
  }
  if (sells.size === 0) return null
  // more pairs than this can't be quoted, built and signed while the prices still hold
  for (const k of [...sells.keys()].slice(MAX_SIDE)) sells.delete(k)
  for (const k of [...buys.keys()].slice(MAX_SIDE)) buys.delete(k)
  const tw = [...buys.values()].reduce((a, b) => a + b, 0)
  // a title must never promise a trade that was dropped above
  const changed = sells.size !== p.sells.length || buys.size !== p.buys.length
  const title = `Trim ${[...sells].map(([i, pct]) => `${r.assets[i].symbol} by ${Math.round(pct)}%`).join(' and ')} into ${[...buys.keys()].map((k) => allow.get(k)?.symbol ?? k).join(' & ')}`
  return {
    headline: (changed ? title : plain(p.headline, r)).slice(0, 80),
    why: plain(p.why, r).slice(0, 280),
    mode: p.mode,
    sells: [...sells].map(([i, pct]) => ({ i, pct: round(pct, 2) })),
    buys: [...buys].map(([key, w]) => ({ key, weight: round(w / tw, 4) })),
  }
}

/** Default assumption for buy targets with no covariance data (xStocks, gold not held). */
const ASSUMED_VOL_ANN: Record<string, number> = { usd: 0, gold: 0.15, xstock: 0.2, btc: 0.5 }

/** Annualised portfolio vol over assets before/after moving weight as described. */
export function projectVol(
  r: RiskResult,
  sells: { i: number; pct: number }[],
  buys: { mint: string; kind: string; weight: number }[],
) {
  const n = r.assets.length
  const tot = r.assets.reduce((s, a) => s + a.weight, 0) || 1
  const w0 = r.assets.map((a) => a.weight / tot)
  const ids = r.assets.map((a) => a.mint)
  const extra: { id: string; varBar: number | null }[] = []
  const w1 = [...w0]
  let moved = 0
  for (const s of sells) {
    const d = w0[s.i] * (s.pct / 100)
    w1[s.i] -= d
    moved += d
  }
  const perBar = r.barSeconds / SECONDS_PER_YEAR
  for (const b of buys) {
    const held = ids.indexOf(b.mint)
    if (held >= 0) {
      w1[held] += moved * b.weight
      continue
    }
    const matrixId = b.mint === CBBTC_MINT ? 'BTC' : b.mint
    const inMatrix = r.matrix.ids.includes(matrixId)
    ids.push(matrixId)
    w1.push(moved * b.weight)
    extra.push({ id: matrixId, varBar: inMatrix ? null : (ASSUMED_VOL_ANN[b.kind] ?? 0.2) ** 2 * perBar })
  }
  const N = ids.length
  const w0x = [...w0, ...Array(N - n).fill(0)]
  const assetVol = (k: number) => (k < n ? r.assets[k].vol : null)
  const cov = (a: number, b: number): number => {
    const ea = a >= n ? extra[a - n] : null
    const eb = b >= n ? extra[b - n] : null
    if ((ea && ea.varBar != null) || (eb && eb.varBar != null)) return a === b ? (ea?.varBar ?? 0) : 0
    const i = r.matrix.ids.indexOf(ids[a])
    const j = r.matrix.ids.indexOf(ids[b])
    if (i < 0 || j < 0) return 0
    const c = r.matrix.cov[i]?.[j]
    if (c != null) return c
    const p = r.matrix.rho[i]?.[j]
    const si = assetVol(a) ?? 0
    const sj = assetVol(b) ?? 0
    return p != null ? p * si * sj : a === b ? si * si : 0
  }
  const vol = (w: number[]) => {
    let v = 0
    for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) v += w[a] * w[b] * cov(a, b)
    return Math.sqrt(Math.max(0, v)) / Math.sqrt(perBar)
  }
  return { before: vol(w0x), after: vol(w1) }
}

/** Twap when any leg's impact exceeds this, or the leg is bigger than the verified safe max. */
export const TWAP_IMPACT = 0.01

export async function enrich(
  s: NonNullable<ReturnType<typeof sanitize>>,
  r: RiskResult,
  allow: Allowlist,
  quote: QuoteFn,
  source: Card['source'],
): Promise<Card> {
  const sells = await Promise.all(
    s.sells.map(async ({ i, pct }) => {
      const a = r.assets[i]
      const raw = (BigInt(a.rawAmount) * BigInt(Math.round(pct * 100))) / 10_000n
      const usd = a.exitUsd * (pct / 100)
      const q = raw > 0n ? await quote(a.mint, raw).catch(() => null) : null
      const impact = q ? q.impact : cpmmImpact(usd, a.liquidity.reserveUsd)
      const overSafe = a.liquidity.safeMax.source === 'jupiter' && usd > a.liquidity.safeMax.usd * 1.05
      return { a, pct, usd, impact, twap: impact > TWAP_IMPACT || overSafe }
    }),
  )
  const totalUsd = sells.reduce((t, x) => t + x.usd, 0)
  const impactBps = Math.round((totalUsd > 0 ? sells.reduce((t, x) => t + x.impact * x.usd, 0) / totalUsd : 0) * 10_000)
  const buys = s.buys.map((b) => ({ ...allow.get(b.key)!, weight: b.weight }))
  const pv = projectVol(
    r,
    s.sells,
    buys.map((b) => ({ mint: b.mint, kind: b.kind, weight: b.weight })),
  )
  const action = {
    sells: sells.map((x) => ({ mint: x.a.mint, pct: x.pct })),
    buys: buys.map((b) => ({ mint: b.mint, weight: b.weight })),
  }
  const id = createHash('sha1').update(JSON.stringify(action)).digest('hex').slice(0, 12)
  return {
    id,
    headline: s.headline,
    why: s.why,
    action,
    mode: sells.some((x) => x.twap) ? 'twap' : s.mode,
    est_impact_bps: Math.max(0, impactBps),
    est_vol_reduction_pct: pv.before > 0 ? round((1 - pv.after / pv.before) * 100, 1) : 0,
    source,
    legs: {
      sells: sells.map((x) => ({ mint: x.a.mint, symbol: x.a.symbol, pct: x.pct, usd: round(x.usd, 2) })),
      buys: buys.map((b) => ({ mint: b.mint, symbol: b.symbol, weight: b.weight })),
    },
    projectedVolAnn: { before: round(pv.before, 4), after: round(pv.after, 4) },
  }
}

// ---------------------------------------------------------------------------------
// Rule-based cards: used when no LLM key is set or the LLM call fails
// ---------------------------------------------------------------------------------

/** One card that trims a single asset: more when it is thin, less when it is calm. */
export function focusProposal(r: RiskResult, i: number): Proposal {
  const a = r.assets[i]
  const thin = a.liquidity.score < 40
  const pct = thin || (a.volAnn ?? 0) > 1 ? 50 : 30
  const vol = a.volAnn == null ? '' : ` at ${Math.round(a.volAnn * 100)}% volatility`
  return {
    headline: `Trim ${a.symbol} by ${pct}%`,
    why: `${a.symbol} is ${Math.round(a.weight * 100)}% of your portfolio${vol}${thin ? `, and its liquidity health is only ${a.liquidity.score}/100` : ''}.`,
    sells: [{ asset: `A${i + 1}`, pct }],
    buys: [{ asset: 'USDC', weight: 1 }],
    mode: 'instant',
  }
}

export function ruleProposals(r: RiskResult, allow: Allowlist): Proposal[] {
  const out: Proposal[] = []
  const tot = r.assets.reduce((s, a) => s + a.weight, 0) || 1
  const id = (i: number) => `A${i + 1}`
  const risky = r.assets.map((a, i) => ({ a, i, w: a.weight / tot })).filter((x) => !STABLE_MINTS.has(x.a.mint))
  const hedge = allow.has('GOLD') ? 'GOLD' : allow.has('GLDx') ? 'GLDx' : null

  const top = [...risky].sort((x, y) => y.w - x.w)[0]
  if (top && top.w > 0.35) {
    const pct = Math.round((1 - 0.25 / top.w) * 100)
    const intoBtc = top.a.mint !== CBBTC_MINT
    out.push({
      headline: `Trim ${top.a.symbol} by ${pct}%`,
      why: `${top.a.symbol} is ${Math.round(top.w * 100)}% of the portfolio. Bringing it to 25% cuts single-asset risk.`,
      sells: [{ asset: id(top.i), pct }],
      buys: intoBtc
        ? [
            { asset: 'USDC', weight: 0.6 },
            { asset: 'CBBTC', weight: 0.4 },
          ]
        : [{ asset: 'USDC', weight: 1 }],
      mode: 'instant',
    })
  }

  const thin = risky
    .filter((x) => x.a.liquidity.score < 40 && x.w > 0.05 && x.i !== top?.i)
    .sort((x, y) => x.a.liquidity.score - y.a.liquidity.score)[0]
  if (thin) {
    out.push({
      headline: `Exit half of ${thin.a.symbol} while liquidity lasts`,
      why: `Liquidity health ${thin.a.liquidity.score}/100 with ${Math.round(thin.w * 100)}% weight; a full exit would move the pool ${Math.round((thin.a.liquidity.impact ?? 0) * 100)}%.`,
      sells: [{ asset: id(thin.i), pct: 50 }],
      buys: [{ asset: 'USDC', weight: 1 }],
      mode: 'twap',
    })
  }

  // most correlated volatile pair: trim the more volatile side
  let best: { i: number; j: number; rho: number } | null = null
  for (const x of risky)
    for (const y of risky) {
      if (x.i >= y.i) continue
      const a = r.matrix.ids.indexOf(x.a.mint)
      const b = r.matrix.ids.indexOf(y.a.mint)
      const rho = a < 0 || b < 0 ? null : r.matrix.rho[a]?.[b]
      if (rho != null && rho > 0.8 && x.w + y.w > 0.2 && (!best || rho > best.rho)) best = { i: x.i, j: y.i, rho }
    }
  if (best && out.length < 3) {
    const [hi, lo] =
      (r.assets[best.i].volAnn ?? 0) >= (r.assets[best.j].volAnn ?? 0) ? [best.i, best.j] : [best.j, best.i]
    if (hi !== top?.i && hi !== thin?.i) {
      out.push({
        headline: `Cut ${r.assets[hi].symbol} overlap with ${r.assets[lo].symbol}`,
        why: `They move together (ρ ${best.rho.toFixed(2)}), so holding both adds risk without diversification.`,
        sells: [{ asset: id(hi), pct: 30 }],
        buys: hedge
          ? [
              { asset: 'USDC', weight: 0.5 },
              { asset: hedge, weight: 0.5 },
            ]
          : [{ asset: 'USDC', weight: 1 }],
        mode: 'instant',
      })
    }
  }

  // a small but wild holding can carry most of the risk
  const risk = (x: (typeof risky)[number]) => x.w * (x.a.volAnn ?? 0)
  const total = risky.reduce((s, x) => s + risk(x), 0)
  const wild = [...risky].sort((x, y) => risk(y) - risk(x))[0]
  if (wild && wild.i !== top?.i && wild.i !== thin?.i && risk(wild) > 0.25 * total) {
    out.push({
      headline: `Trim ${wild.a.symbol} by 50% into USDC`,
      why: `${wild.a.symbol} is only ${Math.round(wild.w * 100)}% of the portfolio, but at ${Math.round((wild.a.volAnn ?? 0) * 100)}% volatility it drives much of the risk.`,
      sells: [{ asset: id(wild.i), pct: 50 }],
      buys: [{ asset: 'USDC', weight: 1 }],
      mode: 'instant',
    })
  }
  return out.slice(0, 4)
}

/** A hedge has to lower the portfolio's volatility. Selling the calm part of a wild wallet does the opposite. */
export const lowersRisk = (c: Pick<Card, 'est_vol_reduction_pct'>) => c.est_vol_reduction_pct > 0
