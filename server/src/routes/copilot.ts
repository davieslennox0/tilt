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
  LLM_SCHEMA,
  LlmCards,
  Proposal,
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
  async function cardsFor(owner: string, tf: Timeframe): Promise<CardsResult> {
    const r = await deps.computeRisk(owner, tf)
    const registry = await loadRegistry(deps.cg, deps.cache)
    const allow = buildAllowlist(registry, r.assets)

    let proposals: Proposal[] = []
    let source: CardsResult['source'] = 'rules'
    let note: string | undefined
    if (r.assets.length === 0) note = 'no_priced_assets'
    else if (!deps.llm) note = 'llm_not_configured'
    else {
      try {
        const out = await deps.llm.json({
          system: SYSTEM_PROMPT,
          user: userPrompt(summarize(r), allow),
          name: 'hedge_cards',
          schema: LLM_SCHEMA as unknown as Record<string, unknown>,
          validate: LlmCards,
        })
        proposals = out.cards.slice(0, 3)
        source = 'llm'
      } catch (e) {
        note = `llm_failed: ${(e as Error).message.slice(0, 120)}`
        app.log.warn({ err: (e as Error).message }, 'copilot LLM failed; using rules')
      }
    }
    if (source === 'rules') proposals = ruleProposals(r, allow)

    const quote = async (mint: string, raw: bigint) => (deps.jup ? deps.jup.quote(mint, raw) : null)
    const cards: Card[] = []
    for (const p of proposals) {
      const s = sanitize(p, r, allow)
      if (!s) continue
      const c = await enrich(s, r, allow, quote, source)
      Card.parse(c) // spec schema: throws if the server built something malformed
      if (!cards.some((x) => x.id === c.id)) cards.push(c)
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

  app.get<{ Params: { pubkey: string }; Querystring: { tf?: string } }>('/wallet/:pubkey/cards', async (req, reply) => {
    const { pubkey } = req.params
    const tf = req.query.tf ?? '24h'
    if (!isPubkey(pubkey)) return reply.code(400).send({ error: 'invalid_pubkey' })
    if (!isTimeframe(tf)) return reply.code(400).send({ error: 'invalid_tf' })
    try {
      return await deps.cache.wrap(`cards:${pubkey}:${tf}`, CARDS_TTL_MS, () => cardsFor(pubkey, tf))
    } catch (e) {
      req.log.error(e)
      return reply.code(502).send({ error: 'copilot_error', message: (e as Error).message })
    }
  })

  return { cardsFor }
}
