import { useQuery } from '@tanstack/react-query'
import { api } from '@/features/net/api'
import type { Bar, Timeframe } from './risk-types'

/** Bars behind the focused candle. The live price moves the newest one between refreshes. */
export function useHistory(mint: string | undefined, tf: Timeframe): Bar[] {
  const q = useQuery({
    queryKey: ['history', mint, tf],
    enabled: !!mint,
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async () => (await api<{ bars: Bar[] }>(`/asset/${mint}/history?tf=${tf}`)).bars,
  })
  return q.data ?? EMPTY
}
const EMPTY: Bar[] = []

export type Impact = { usd: number; impact: number | null }

/** Price impact of selling $100, $1k and $10k, from Jupiter quotes the server caches for a minute. */
export function useImpact(mint: string) {
  return useQuery({
    queryKey: ['impact', mint],
    staleTime: 60_000,
    retry: 1,
    queryFn: async () => (await api<{ sizes: Impact[] }>(`/asset/${mint}/impact`)).sizes,
  })
}

export type Pnl = { avgBuyUsd: number | null; unrealizedUsd: number | null }

export function usePnl(owner: string | undefined, mint: string, held: boolean) {
  return useQuery({
    queryKey: ['pnl', owner, mint],
    enabled: !!owner && held,
    staleTime: 60_000,
    retry: 1,
    queryFn: () => api<Pnl>(`/wallet/${owner}/pnl/${mint}`),
  })
}
