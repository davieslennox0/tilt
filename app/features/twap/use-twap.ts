import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { VersionedTransaction } from '@solana/web3.js'
import { toByteArray } from 'react-native-quick-base64'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { AppConfig } from '@/constants/app-config'
import type { BuildResult, Card } from '@/features/copilot/copilot-types'

export type Twap = {
  id: string
  owner: string
  cardId: string | null
  headline: string
  sells: { mint: string; totalRaw: string; soldRaw: string }[]
  buys: { mint: string; weight: number }[]
  slices: number
  done: number
  intervalMs: number
  nextAt: number
  status: 'active' | 'done' | 'cancelled'
  hasPush: boolean
  due: boolean
  createdAt: number
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${AppConfig.apiUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok)
    throw new Error(j.error ? `${j.error}${j.errors?.[0] ? `: ${j.errors[0].error}` : ''}` : `HTTP ${res.status}`)
  return j as T
}

export function useTwaps(owner: string) {
  return useQuery({
    queryKey: ['twaps', owner],
    refetchInterval: 30_000,
    queryFn: async () => (await api<{ twaps: Twap[] }>(`/wallet/${owner}/twaps`)).twaps,
  })
}

function useInvalidate(owner: string) {
  const qc = useQueryClient()
  return () => {
    for (const k of ['twaps', 'activity', 'risk', 'cards', 'wallet-scan'])
      qc.invalidateQueries({ queryKey: [k, owner] })
  }
}

export function useCreateTwap(owner: string, pushToken: string | null) {
  const invalidate = useInvalidate(owner)
  return useMutation({
    mutationFn: (card: Card) =>
      api<{ twap: Twap }>('/twap/create', {
        owner,
        cardId: card.id,
        headline: card.headline,
        action: card.action,
        pushToken: pushToken ?? undefined,
      }),
    onSettled: invalidate,
  })
}

/** Build the due slice (re-quoted now), refuse stale quotes, sign + send the batch, report. */
export function useSignSlice(owner: string) {
  const { signAndSendTransactions } = useMobileWallet()
  const invalidate = useInvalidate(owner)
  return useMutation({
    mutationFn: async (t: Twap) => {
      const build = () => api<BuildResult & { slice: number; slices: number }>(`/twap/${t.id}/build`, { owner })
      let b = await build()
      if (Date.now() > b.expiresAt - 3_000) b = await build()
      if (Date.now() > b.expiresAt) throw new Error('Quote expired before signing. Try again.')
      const txs = b.legs.map((l) => VersionedTransaction.deserialize(toByteArray(l.tx)))
      const signatures = (await signAndSendTransactions(txs, b.minContextSlot)) as unknown as string[]
      return api<{ twap: Twap | null }>(`/twap/${t.id}/report`, { owner, signatures })
    },
    onSettled: invalidate,
  })
}

export function useCancelTwap(owner: string) {
  const invalidate = useInvalidate(owner)
  return useMutation({ mutationFn: (t: Twap) => api(`/twap/${t.id}/cancel`, { owner }), onSettled: invalidate })
}
