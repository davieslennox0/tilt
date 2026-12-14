import { useQuery } from '@tanstack/react-query'
import { api } from '@/features/net/api'
import type { ScanResult } from './scan-types'

export function useWalletScan(owner: string | undefined) {
  return useQuery({
    queryKey: ['wallet-scan', owner],
    enabled: !!owner,
    staleTime: 15_000,
    queryFn: () => api<ScanResult>(`/wallet/${owner}/scan`),
  })
}
