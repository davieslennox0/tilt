import { fetchData } from '@/features/net/fetch-data'
import { useQuery } from '@tanstack/react-query'
import { AppConfig } from '@/constants/app-config'
import type { ScanResult } from './scan-types'

export function useWalletScan(owner: string | undefined) {
  return useQuery({
    queryKey: ['wallet-scan', owner],
    enabled: !!owner,
    staleTime: 15_000,
    queryFn: async (): Promise<ScanResult> => {
      const res = await fetchData(`${AppConfig.apiUrl}/wallet/${owner}/scan`)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Scan failed (${res.status})`)
      }
      return res.json()
    },
  })
}
