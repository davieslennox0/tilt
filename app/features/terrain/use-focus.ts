import { fetchData } from '@/features/net/fetch-data'
import { useQuery } from '@tanstack/react-query'
import { AppConfig } from '@/constants/app-config'
import type { Bar, Timeframe } from './risk-types'

async function get<T>(path: string): Promise<T> {
  const res = await fetchData(`${AppConfig.apiUrl}${path}`)
  if (!res.ok) throw new Error(`Request failed (${res.status})`)
  return res.json()
}

/** Bars behind the focused candle. The live price moves the newest one between refreshes. */
export function useHistory(mint: string | undefined, tf: Timeframe): Bar[] {
  const q = useQuery({
    queryKey: ['history', mint, tf],
    enabled: !!mint,
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async () => (await get<{ bars: Bar[] }>(`/asset/${mint}/history?tf=${tf}`)).bars,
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
    queryFn: async () => (await get<{ sizes: Impact[] }>(`/asset/${mint}/impact`)).sizes,
  })
}

export type Pnl = { avgBuyUsd: number | null; unrealizedUsd: number | null }

export function usePnl(owner: string | undefined, mint: string, held: boolean) {
  return useQuery({
    queryKey: ['pnl', owner, mint],
    enabled: !!owner && held,
    staleTime: 60_000,
    retry: 1,
    queryFn: () => get<Pnl>(`/wallet/${owner}/pnl/${mint}`),
  })
}
