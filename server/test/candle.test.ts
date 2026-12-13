import { describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import type { CoinGecko } from '../src/coingecko/client.js'
import { windowCandle } from '../src/market/candle.js'
import { priceRoutes } from '../src/routes/prices.js'

const bar = (t: number, o: number, h: number, l: number, c: number) => ({ t, o, h, l, c, v: 1 })
const NOW = 1_800_000_030 // 30 s into the bar that starts at …000

describe('windowCandle', () => {
  const bars = [
    bar(1_799_999_700, 50, 99, 1, 60), // 5 min before the current bar: outside the 5m window
    bar(1_799_999_760, 100, 104, 98, 103),
    bar(1_800_000_000, 103, 110, 101, 108),
  ]
  it('5m covers the last five 1m bars only', () => {
    expect(windowCandle(bars, '5m', NOW)).toEqual({ o: 100, h: 110, l: 98, c: 108, bars: 2, rollsAt: 1_800_000_060_000 })
  })
  it('1h uses all sixty bars', () => {
    expect(windowCandle(bars, '1h', NOW)).toMatchObject({ o: 50, h: 110, l: 1, c: 108, bars: 3 })
  })
  it('is flat at the last price when nothing traded, null when nothing is known', () => {
    expect(windowCandle([bars[0]], '5m', NOW)).toMatchObject({ o: 60, h: 60, l: 60, c: 60, bars: 0 })
    expect(windowCandle([], '5m', NOW)).toBeNull()
  })
})

describe('GET /prices', () => {
  const SOL = 'So11111111111111111111111111111111111111112'
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  it('sorts and dedupes mints for a shared cache key, and rejects junk', async () => {
    const paths: string[] = []
    const cg = {
      get: async (_: string, path: string) => {
        paths.push(path)
        return { data: { attributes: { token_prices: { [SOL]: '57.5', [USDC]: '1' } } } }
      },
    } as unknown as CoinGecko
    const app = Fastify()
    priceRoutes(app, { cg })
    const a = await app.inject(`/prices?mints=${SOL},${USDC},${SOL}`)
    await app.inject(`/prices?mints=${USDC},${SOL}`)
    expect(a.json()).toEqual({ prices: { [SOL]: 57.5, [USDC]: 1 } })
    expect(paths[0]).toBe(paths[1])
    expect((await app.inject('/prices')).statusCode).toBe(400)
    expect((await app.inject('/prices?mints=nope')).statusCode).toBe(400)
  })
})
