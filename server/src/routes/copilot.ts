import type { FastifyInstance } from 'fastify'
import { TieredCache } from '../lib/cache.js'
import { CoinGecko } from '../coingecko/client.js'
import { Jupiter } from '../jupiter/client.js'
import { Cerebras } from '../llm/cerebras.js'
import { isTimeframe, Timeframe } from '../market/ohlcv.js'
import { loadRegistry } from '../risk/xstock.js'
import { isPubkey } from '../solana/rpc.js'
import type { RiskResult } from './risk.js'
import {
  buildAllowlist,
  Card,
  enrich,
  focusProposal,
  LLM_SCHEMA,
  LlmCards,
  Proposal,
  lowersRisk,
  ruleProposals,
  sanitize,
  summarize,
  SYSTEM_PROMPT,
  userPrompt,
} from '../copilot/cards.js'

export type CardsResult = {
  tf: Timeframe
  source: 'llm' | 'rules'
  model: string | null
  /** why the LLM was skipped, if it was */
  note?: string
  computedAt: string
  cards: Card[]
}

export const CARDS_TTL_MS = 120_000

export function copilotRoutes(
  app: FastifyInstance,
  deps: {
    cache: TieredCache
    cg: CoinGecko
    jup?: Jupiter
    llm?: Cerebras
    computeRisk: (owner: string, tf: Timeframe) => Promise<RiskResult>
  },
) {
  async function cardsFor(owner: string, tf: Timeframe, mint?: string): Promise<CardsResult> {
    const r = await deps.computeRisk(owner, tf)
    const registry = await loadRegistry(deps.cg, deps.cache)
    const allow = buildAllowlist(registry, r.assets)

    const focus = mint ? r.assets.findIndex((a) => a.mint === mint) : undefined
    if (focus === -1)
      return { tf, source: 'rules', model: null, note: 'not_held', computedAt: new Date().toISOString(), cards: [] }

    let proposals: Proposal[] = []
    let source: CardsResult['source'] = 'rules'
    let note: string | undefined
    if (r.assets.length === 0) note = 'no_priced_assets'
    else if (!deps.llm) note = 'llm_not_configured'
    else {
      try {
        const out = await deps.llm.json({
          system: SYSTEM_PROMPT,
          user: userPrompt(summarize(r), allow, focus),
          name: 'hedge_cards',
          schema: LLM_SCHEMA as unknown as Record<string, unknown>,
          validate: LlmCards,
        })
        const only = `A${(focus ?? 0) + 1}`
        proposals =
          focus == null
            ? out.cards.slice(0, 3)
            : out.cards.filter((c) => c.sells.length === 1 && c.sells[0].asset.trim() === only).slice(0, 1)
        if (focus == null || proposals.length) source = 'llm'
      } catch (e) {
        note = `llm_failed: ${(e as Error).message.slice(0, 120)}`
        app.log.warn({ err: (e as Error).message }, 'copilot LLM failed; using rules')
      }
    }
    if (source === 'rules') proposals = focus == null ? ruleProposals(r, allow) : [focusProposal(r, focus)]

    const quote = async (mint: string, raw: bigint) => (deps.jup ? deps.jup.quote(mint, raw) : null)
    const build = async (from: Proposal[], by: CardsResult['source']) => {
      const cards: Card[] = []
      for (const p of from) {
        const s = sanitize(p, r, allow)
        if (!s) continue
        const c = await enrich(s, r, allow, quote, by)
        Card.parse(c) // spec schema: throws if the server built something malformed
        // with one asset in focus the user asked for exactly this trade, so it is shown with its real effect
        if (focus == null && !lowersRisk(c)) continue
        if (!cards.some((x) => x.id === c.id)) cards.push(c)
      }
      // the most useful hedge first
      return cards.sort((a, b) => b.est_vol_reduction_pct - a.est_vol_reduction_pct).slice(0, 3)
    }
    let cards = await build(proposals, source)
    // the model sometimes sees nothing to do in a wallet that is nearly all one token; the rules decide that
    if (!cards.length && source === 'llm') {
      const ruled = await build(focus == null ? ruleProposals(r, allow) : [focusProposal(r, focus)], 'rules')
      if (ruled.length) [cards, source, note] = [ruled, 'rules', 'llm_no_cards']
    }
    return {
      tf,
      source,
      model: source === 'llm' ? deps.llm!.model : null,
      note,
      computedAt: new Date().toISOString(),
      cards,
    }
  }

  app.get<{ Params: { pubkey: string }; Querystring: { tf?: string; mint?: string } }>('/wallet/:pubkey/cards', async (req, reply) => {
    const { pubkey } = req.params
    const tf = req.query.tf ?? '24h'
    const mint = req.query.mint || undefined
    if (!isPubkey(pubkey) || (mint && !isPubkey(mint))) return reply.code(400).send({ error: 'invalid_pubkey' })
    if (!isTimeframe(tf)) return reply.code(400).send({ error: 'invalid_tf' })
    try {
      return await deps.cache.wrap(`cards:${pubkey}:${tf}${mint ? `:${mint}` : ''}`, CARDS_TTL_MS, () =>
        cardsFor(pubkey, tf, mint),
      )
    } catch (e) {
      req.log.error(e)
      return reply.code(502).send({ error: 'copilot_error' })
    }
  })

  return { cardsFor }
}
