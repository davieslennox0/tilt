import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { sliceCount, sliceRaw, TWAP_MAX_SLICES } from '../src/twap/plan.js'
import { TwapStore } from '../src/store/twap.js'
import { Watchers } from '../src/store/watchers.js'
import { liquidityAlerts } from '../src/alerts/poller.js'
import { planLegs } from '../src/execute/build.js'
import { isExpoToken, sendPush } from '../src/push/expo.js'
import type { Holding } from '../src/routes/wallet.js'

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const MEME = 'MEMEmint1111111111111111111111111111111111'

describe('twap plan', () => {
  it('slices scale with impact and stay within bounds', () => {
    expect(sliceCount(null)).toBe(2)
    expect(sliceCount(0.01)).toBe(2)
    expect(sliceCount(0.05)).toBe(7)
    expect(sliceCount(0.9)).toBe(TWAP_MAX_SLICES)
  })
  it('equal slices, last slice takes the remainder', () => {
    const s = { mint: MEME, totalRaw: '1000', soldRaw: '0' }
    expect(sliceRaw(s, 3, 0)).toBe(333n)
    expect(sliceRaw({ ...s, soldRaw: '666' }, 3, 2)).toBe(334n)
    expect(sliceRaw({ ...s, soldRaw: '1000' }, 3, 2)).toBe(0n)
  })
  it('raw sell amounts override pct and are clipped to the live balance', () => {
    const { legs } = planLegs(
      { sells: [{ mint: MEME, pct: 100, raw: '5000' }], buys: [{ mint: USDC, weight: 1 }] },
      new Map([[MEME, 1200n]]),
    )
    expect(legs).toEqual([{ inputMint: MEME, outputMint: USDC, amount: 1200n }])
  })
})

describe('twap store', () => {
  it('runs a plan to completion and books what was sold', () => {
    const st = new TwapStore(new Database(':memory:'))
    const t = st.create({ owner: 'o', device: 'd', cardId: 'c', headline: 'h', sells: [{ mint: MEME, totalRaw: '900', soldRaw: '0' }], buys: [{ mint: USDC, weight: 1 }], slices: 3, intervalMs: 600_000, nextAt: 0, pushToken: null })
    expect(st.due(1).map((x) => x.id)).toEqual([t.id])
    for (let k = 0; k < 3; k++) {
      st.setPending(t.id, { [MEME]: String(sliceRaw(st.get(t.id)!.sells[0], 3, k)) })
      st.completeSlice(t.id, 1000 * k)
    }
    const end = st.get(t.id)!
    expect(end.status).toBe('done')
    expect(end.sells[0].soldRaw).toBe('900')
    expect(st.due(10 ** 13)).toEqual([])
  })
  it('a report without a built slice does not advance', () => {
    const st = new TwapStore(new Database(':memory:'))
    const t = st.create({ owner: 'o', device: 'd', cardId: null, headline: 'h', sells: [{ mint: MEME, totalRaw: '10', soldRaw: '0' }], buys: [], slices: 2, intervalMs: 1, nextAt: 0, pushToken: null })
    expect(st.completeSlice(t.id)!.done).toBe(0)
    st.cancel(t.id)
    expect(st.get(t.id)!.status).toBe('cancelled')
  })
})

describe('alerts', () => {
  const h = (symbol: string, weight: number, pool: string | null): Holding =>
    ({ mint: symbol, symbol, weight, dust: false, pool: pool ? { address: pool, reserveUsd: 1000 } : null }) as unknown as Holding
  it('fires on >30% 1h liquidity drop for material positions only', () => {
    const changes: Record<string, number | null> = { p1: -0.45, p2: -0.1, p3: -0.6 }
    const a = liquidityAlerts([h('A', 0.3, 'p1'), h('B', 0.3, 'p2'), h('C', 0.01, 'p3'), h('D', 0.5, null)], (p) => changes[p])
    expect(a.map((x) => x.symbol)).toEqual(['A'])
    expect(a[0].message).toMatch(/45%/)
  })
  it('cooldown dedupes repeated alerts', () => {
    const w = new Watchers(new Database(':memory:'))
    expect(w.claim('k', 1000, 0)).toBe(true)
    expect(w.claim('k', 1000, 500)).toBe(false)
    expect(w.claim('k', 1000, 1500)).toBe(true)
  })
  it('push only goes to valid Expo tokens', async () => {
    expect(isExpoToken('ExponentPushToken[abc123]')).toBe(true)
    expect(isExpoToken('hello')).toBe(false)
    let sent: unknown[] = []
    const f = (async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string)
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    const n = await sendPush(
      [
        { to: 'ExponentPushToken[x]', title: 't', body: 'b' },
        { to: 'junk', title: 't', body: 'b' },
      ],
      undefined,
      f,
    )
    expect(n).toBe(1)
    expect(sent).toHaveLength(1)
  })
})
