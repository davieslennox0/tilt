import { fetchData } from '@/features/net/fetch-data'
import { useQuery } from '@tanstack/react-query'
import { AppConfig } from '@/constants/app-config'
import type { AssetRisk } from './risk-types'

const POLL_MS = 15_000

/** Live USD prices for the tokens on screen, through our backend's 15 s cache. */
export function useLivePrices(mints: string[]): Record<string, number> {
  const key = [...mints].sort().join(',')
  const q = useQuery({
    queryKey: ['prices', key],
    enabled: key.length > 0,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
    staleTime: POLL_MS,
    queryFn: async (): Promise<Record<string, number>> => {
      const res = await fetchData(`${AppConfig.apiUrl}/prices?mints=${key}`)
      if (!res.ok) throw new Error(`Prices failed (${res.status})`)
      return (await res.json()).prices
    },
  })
  return q.data ?? EMPTY
}
const EMPTY: Record<string, number> = {}

/** Refetch just after the current bar closes, so candles are rebuilt from fresh OHLCV. */
export function untilRollover(assets: Pick<AssetRisk, 'candle'>[] | undefined): number {
  const next = Math.min(...(assets ?? []).map((a) => a.candle?.rollsAt ?? Infinity))
  if (!Number.isFinite(next)) return 60_000
  return Math.min(5 * 60_000, Math.max(15_000, next + 5_000 - Date.now()))
}
