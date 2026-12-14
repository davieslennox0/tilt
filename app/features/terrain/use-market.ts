import { useQuery } from '@tanstack/react-query'
import { api } from '@/features/net/api'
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
    queryFn: () => api<MarketResult>(`/market/risk?tf=${tf}${add ? `&add=${add}` : ''}`),
  })
}
