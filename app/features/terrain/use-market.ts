import { useQuery } from '@tanstack/react-query'
import { AppConfig } from '@/constants/app-config'
import { untilRollover } from './use-live-prices'
import type { MarketResult, Timeframe } from './risk-types'

/** Tradable universe (xStocks + majors), independent of what the wallet holds. */
export function useMarket(tf: Timeframe, enabled: boolean) {
  return useQuery({
    queryKey: ['market', tf],
    enabled,
    staleTime: 15_000,
    refetchInterval: (q) => untilRollover(q.state.data?.assets),
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<MarketResult> => {
      const res = await fetch(`${AppConfig.apiUrl}/market/risk?tf=${tf}`)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Market data failed (${res.status})`)
      }
      return res.json()
    },
  })
}
