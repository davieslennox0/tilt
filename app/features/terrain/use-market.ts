import { fetchData } from '@/features/net/fetch-data'
import { useQuery } from '@tanstack/react-query'
import { AppConfig } from '@/constants/app-config'
import { untilRollover } from './use-live-prices'
import type { MarketResult, Timeframe } from './risk-types'

/** Liquid xStocks and majors plus the user's own picks, independent of what the wallet holds. */
export function useMarket(tf: Timeframe, enabled: boolean, picks: string[]) {
  const add = [...picks].sort().join(',')
  return useQuery({
    queryKey: ['market', tf, add],
    enabled,
    staleTime: 15_000,
    refetchInterval: (q) => untilRollover(q.state.data?.assets),
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<MarketResult> => {
      const res = await fetchData(`${AppConfig.apiUrl}/market/risk?tf=${tf}${add ? `&add=${add}` : ''}`)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Market data failed (${res.status})`)
      }
      return res.json()
    },
  })
}
