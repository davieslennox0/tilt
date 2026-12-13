import type { Bar } from '../risk/stats.js'
import { barSeconds, Timeframe, TIMEFRAMES } from './ohlcv.js'

export type Candle = {
  o: number
  h: number
  l: number
  c: number
  /** traded bars in the window; 0 = no trades, so the candle is flat at the last known price */
  bars: number
  /** ms; when the current bar closes and the window slides */
  rollsAt: number
}

/** Bars in the focus mode history row. */
export const historyBars = (tf: Timeframe) => (tf === '5m' ? 30 : TIMEFRAMES[tf].limit)

/** The last `historyBars` candles, oldest first. Steps without a trade are flat at the previous close. */
export function historyRow(bars: Bar[], tf: Timeframe, nowSec = Date.now() / 1000): Omit<Bar, 'v'>[] {
  const step = barSeconds(tf)
  const byStep = new Map(bars.map((b) => [Math.floor(b.t / step), b]))
  const current = Math.floor(nowSec / step)
  const first = current - historyBars(tf) + 1
  let last = bars.filter((b) => b.t < first * step).sort((a, b) => b.t - a.t)[0]?.c
  const out: Omit<Bar, 'v'>[] = []
  for (let k = first; k <= current; k++) {
    const b = byStep.get(k)
    if (b) out.push({ t: k * step, o: b.o, h: b.h, l: b.l, c: (last = b.c) })
    else if (last != null) out.push({ t: k * step, o: last, h: last, l: last, c: last })
  }
  return out
}

/** Bars per candle. The 5m view fetches 60 one-minute bars for correlation, but its candle covers the last 5. */
export const candleBars = (tf: Timeframe) => (tf === '5m' ? 5 : TIMEFRAMES[tf].limit)

/**
 * One candle for the whole timeframe window. Open is the first traded bar's open, high/low the window extremes;
 * close is the last bar's close, which the app replaces with the live price.
 */
export function windowCandle(bars: Bar[], tf: Timeframe, nowSec = Date.now() / 1000): Candle | null {
  const step = barSeconds(tf)
  const current = Math.floor(nowSec / step) * step
  const start = current - (candleBars(tf) - 1) * step
  const rollsAt = (current + step) * 1000
  const sorted = [...bars].sort((a, b) => a.t - b.t)
  const inside = sorted.filter((b) => b.t >= start)
  if (!inside.length) {
    const last = sorted.at(-1)?.c
    return last == null ? null : { o: last, h: last, l: last, c: last, bars: 0, rollsAt }
  }
  return {
    o: inside[0].o,
    h: Math.max(...inside.map((b) => b.h)),
    l: Math.min(...inside.map((b) => b.l)),
    c: inside.at(-1)!.c,
    bars: inside.length,
    rollsAt,
  }
}
