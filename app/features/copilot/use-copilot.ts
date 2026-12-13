import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { VersionedTransaction } from '@solana/web3.js'
import { toByteArray } from 'react-native-quick-base64'
import { useWallet } from '@/features/wallet/use-wallet'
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

/** With `mint`, one card about that holding only. */
export function useCards(owner: string, tf: Timeframe, mint?: string) {
  return useQuery({
    queryKey: ['cards', owner, tf, mint ?? null],
    staleTime: 60_000,
    queryFn: () => api<CardsResult>(`/wallet/${owner}/cards?tf=${tf}${mint ? `&mint=${mint}` : ''}`),
  })
}

export type ExecResult = { signatures: string[]; built: number; errors: BuildResult['errors'] }

/** Never hand the wallet a quote with less life than this left. */
const SIGN_MARGIN_MS = 2_000
/** A build plus the local time until which it may be signed. */
export type SignableBuild = BuildResult & { signBy: number }

/** Re-quotes and builds the card's swaps. Kept only while the confirm sheet is open. */
export function useBuild(owner: string, card: Card) {
  return useQuery({
    queryKey: ['build', owner, card.id],
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async (): Promise<SignableBuild> => {
      const asked = Date.now()
      const b = await api<BuildResult>(card.buy ? '/execute/buy' : '/execute/build', {
        method: 'POST',
        body: JSON.stringify(
          card.buy ? { owner, ...card.buy } : { owner, cardId: card.id, mode: 'instant', action: card.action },
        ),
      })
      // the answer's travel time counts against the quote
      const travel = Math.min(Date.now() - asked, 3_000)
      return { ...b, signBy: Date.now() + (b.expiresAt - b.serverNow) - travel - SIGN_MARGIN_MS }
    },
  })
}

/** Signs and sends exactly the build the user saw, in one wallet session, then reports the signatures. */
export function useSendBuild(owner: string) {
  const { signAndSendTransactions } = useWallet()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ card, build: b }: { card: Card; build: SignableBuild }): Promise<ExecResult> => {
      if (Date.now() > b.signBy) throw new Error('This quote has expired. Refresh it and try again.')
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
      qc.invalidateQueries({ queryKey: ['pnl', owner] })
      qc.invalidateQueries({ queryKey: ['activity', owner] })
      qc.invalidateQueries({ queryKey: ['wallet-scan', owner] })
    },
  })
}
