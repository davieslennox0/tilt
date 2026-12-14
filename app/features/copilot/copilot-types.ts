// Mirrors server/src/copilot/cards.ts + routes/copilot.ts + routes/execute.ts. Keep in sync.
export type CardAction = { sells: { mint: string; pct: number }[]; buys: { mint: string; weight: number }[] }

export type Card = {
  id: string
  headline: string
  why: string
  action: CardAction
  mode: 'instant' | 'twap'
  est_impact_bps: number
  est_vol_reduction_pct: number
  source: 'llm' | 'rules'
  legs: {
    sells: { mint: string; symbol: string; pct: number; usd: number }[]
    buys: { mint: string; symbol: string; weight: number }[]
  }
  projectedVolAnn: { before: number | null; after: number | null }
  /** set when this is the user's own purchase rather than a hedge */
  buy?: { mint: string; usd: number }
}

export type CardsResult = {
  tf: string
  source: 'llm' | 'rules'
  model: string | null
  note?: string
  computedAt: string
  cards: Card[]
}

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
  tx: string
}

/** A dry run of a card. It never carries a transaction that could be signed. */
export type Simulation = {
  legs: (Omit<BuiltLeg, 'tx'> & { cu: number; bytes: number })[]
  errors: { inputMint: string; outputMint: string; error: string }[]
  decimals: Record<string, number | null>
  /** set for a TWAP, where only the first slice is run */
  schedule: { slices: number; intervalMs: number } | null
}

export type BuildResult = {
  owner: string
  cardId: string | null
  legs: BuiltLeg[]
  errors: { inputMint: string; outputMint: string; error: string }[]
  expiresAt: number
  /** server clock when it answered, so a wrong phone clock can't stretch or cut the quote's life */
  serverNow: number
  decimals: Record<string, number | null>
  minContextSlot: number
}
