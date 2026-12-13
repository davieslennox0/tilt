/** Raw token units → readable amount, without going through a float until the end. */
export function amount(raw: string, decimals: number | null | undefined): string {
  if (decimals == null) return `${raw} units of`
  const s = raw.padStart(decimals + 1, '0')
  const n = Number(`${s.slice(0, s.length - decimals)}.${s.slice(s.length - decimals) || '0'}`)
  if (n === 0) return '0'
  return n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 4 }) : String(Number(n.toPrecision(4)))
}

/** Reasons a leg was left out, from server/src/routes/execute.ts. */
export function buildError(message: string): string {
  const code = message.replace(/^no_leg_built: /, '')
  if (code === 'insufficient_usdc') return "You don't have that much USDC in this wallet."
  if (code === 'asset_not_listed') return "This asset isn't listed on CoinGecko, so Tilt can't buy it."
  if (code === 'no_route') return 'Jupiter has no route for it right now.'
  if (code === 'no_balance') return 'You no longer hold it.'
  if (code === 'quote_stale') return 'The quote got too old while building.'
  if (code.startsWith('impact_')) return 'The price impact is too high for one swap. Use TWAP or a smaller amount.'
  if (code.startsWith('simulation_failed')) return 'A test run of the swap failed, so it was left out.'
  return code
}
