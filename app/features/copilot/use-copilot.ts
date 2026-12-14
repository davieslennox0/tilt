import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { VersionedTransaction } from '@solana/web3.js'
import { toByteArray } from 'react-native-quick-base64'
import { useWallet } from '@/features/wallet/use-wallet'
import { api } from '@/features/net/api'
import type { Timeframe } from '@/features/terrain/risk-types'
import type { BuildResult, Card, CardsResult, Simulation } from './copilot-types'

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
/** When the build may last be signed, on this phone's clock. The answer's travel time counts against the quote. */
export function signBy(b: Pick<BuildResult, 'expiresAt' | 'serverNow'>, asked: number): number {
  const travel = Math.min(Date.now() - asked, 3_000)
  return Date.now() + (b.expiresAt - b.serverNow) - travel - SIGN_MARGIN_MS
}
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
      const b = await api<BuildResult>(
        card.buy ? '/execute/buy' : '/execute/build',
        card.buy ? { owner, ...card.buy } : { owner, cardId: card.id, mode: 'instant', action: card.action },
      )
      return { ...b, signBy: signBy(b, asked) }
    },
  })
}

/** Builds the card's exact transactions for any address and test-runs them. Kept only while the sheet is open. */
export function useSimulation(owner: string, card: Card) {
  return useQuery({
    queryKey: ['simulate', owner, card.id],
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: () =>
      api<Simulation>(
        '/execute/simulate',
        card.buy ? { owner, buy: card.buy } : { owner, mode: card.mode, action: card.action },
      ),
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
      await api('/execute/report', { owner, cardId: card.id, headline: card.headline, signatures }).catch(
        () => undefined,
      )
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
