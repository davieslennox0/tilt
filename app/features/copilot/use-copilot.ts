import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { VersionedTransaction } from '@solana/web3.js'
import { toByteArray } from 'react-native-quick-base64'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { AppConfig } from '@/constants/app-config'
import type { Timeframe } from '@/features/terrain/risk-types'
import type { BuildResult, Card, CardsResult } from './copilot-types'

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${AppConfig.apiUrl}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok)
    throw new Error(
      body.error ? `${body.error}${body.errors?.[0] ? `: ${body.errors[0].error}` : ''}` : `HTTP ${res.status}`,
    )
  return body as T
}

export function useCards(owner: string, tf: Timeframe) {
  return useQuery({
    queryKey: ['cards', owner, tf],
    staleTime: 60_000,
    queryFn: () => api<CardsResult>(`/wallet/${owner}/cards?tf=${tf}`),
  })
}

export type ExecResult = { signatures: string[]; built: number; errors: BuildResult['errors'] }

/**
 * Instant execution: the server re-quotes and builds fresh transactions; we refuse to
 * sign anything whose quote is older than 20 s (rebuild once), then the wallet signs and
 * sends the whole batch in one MWA session.
 */
export function useExecuteCard(owner: string) {
  const { signAndSendTransactions } = useMobileWallet()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (card: Card): Promise<ExecResult> => {
      if (card.mode === 'twap') throw new Error('twap')
      const build = () =>
        api<BuildResult>('/execute/build', {
          method: 'POST',
          body: JSON.stringify({ owner, cardId: card.id, mode: 'instant', action: card.action }),
        })
      let b = await build()
      if (Date.now() > b.expiresAt - 3_000) b = await build() // never sign a stale quote
      if (Date.now() > b.expiresAt) throw new Error('Quote expired before signing. Try again.')
      const txs = b.legs.map((l) => VersionedTransaction.deserialize(toByteArray(l.tx)))
      const signatures = (await signAndSendTransactions(txs, b.minContextSlot)) as unknown as string[]
      await api('/execute/report', {
        method: 'POST',
        body: JSON.stringify({ owner, cardId: card.id, headline: card.headline, signatures }),
      }).catch(() => undefined)
      return { signatures, built: b.legs.length, errors: b.errors }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['risk', owner] })
      qc.invalidateQueries({ queryKey: ['cards', owner] })
      qc.invalidateQueries({ queryKey: ['activity', owner] })
      qc.invalidateQueries({ queryKey: ['wallet-scan', owner] })
    },
  })
}
