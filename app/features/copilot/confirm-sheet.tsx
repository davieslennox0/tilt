import React, { useEffect, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { theme } from '@/constants/theme'
import { explain } from '@/features/net/errors'
import { amount } from './format'
import type { Card } from './copilot-types'
import { ExecResult, useBuild, useSendBuild } from './use-copilot'

const percent = (bps: number) => `${(bps / 100).toFixed(2)}%`

/** Shows exactly what will be signed. Nothing opens the wallet until Confirm is pressed on an unexpired quote. */
export function ConfirmSheet({
  owner,
  card,
  onTwap,
  onSent,
  onClose,
}: {
  owner: string
  card: Card
  onTwap?: (c: Card) => void
  onSent: (r: ExecResult) => void
  onClose: () => void
}) {
  const build = useBuild(owner, card)
  const send = useSendBuild(owner)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [])

  const b = build.data
  const left = b ? Math.ceil((b.signBy - now) / 1000) : 0
  const expired = !!b && left <= 0
  const symbols = new Map([...card.legs.sells, ...card.legs.buys].map((l) => [l.mint, l.symbol]))
  const sym = (mint: string) => symbols.get(mint) ?? `${mint.slice(0, 4)}…`
  const close = () => {
    if (!send.isPending) onClose()
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <Pressable style={s.backdrop} onPress={close} />
      <SafeAreaView edges={['bottom']} style={s.sheet}>
        <Text style={s.title}>Confirm swap{b && b.legs.length > 1 ? 's' : ''}</Text>
        <Text style={s.muted}>{card.headline}</Text>

        {build.isFetching ? (
          <View style={s.loading}>
            <ActivityIndicator color={theme.accent} />
            <Text style={s.muted}>Getting a fresh quote…</Text>
          </View>
        ) : build.error ? (
          <Text style={s.danger}>{explain((build.error as Error).message)}</Text>
        ) : b ? (
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 10 }}>
            {b.legs.map((l) => (
              <View key={`${l.inputMint}-${l.outputMint}`} style={s.leg}>
                <Row
                  label="You sell"
                  value={`${amount(l.inAmount, b.decimals[l.inputMint])} ${sym(l.inputMint)}`}
                  strong
                />
                <Row
                  label="You get about"
                  value={`${amount(l.outAmount, b.decimals[l.outputMint])} ${sym(l.outputMint)}`}
                  strong
                />
                <Row
                  label="At least"
                  value={`${amount(l.minOutAmount, b.decimals[l.outputMint])} ${sym(l.outputMint)}`}
                />
                <Row label="Price impact" value={percent(l.impactBps)} warn={l.impactBps >= 100} />
                <Row label="Max slippage" value={percent(l.slippageBps)} />
                {l.driftBps ? (
                  <Text style={s.warn}>
                    Wider slippage guardrail: this stock trades {percent(l.driftBps)} away from CoinGecko&apos;s price.
                  </Text>
                ) : null}
                <Row label="Route" value={l.route.join(' → ') || '—'} />
              </View>
            ))}
            {b.errors.map((e, i) => (
              <Text key={i} style={s.warn}>
                Not included: {sym(e.inputMint)}
                {e.outputMint ? ` → ${sym(e.outputMint)}` : ''}. {explain(e.error)}
              </Text>
            ))}
          </ScrollView>
        ) : null}

        {send.error ? <Text style={s.danger}>{explain((send.error as Error).message)}</Text> : null}
        {b && !build.isFetching && !build.error && (
          <Text style={[s.muted, expired && { color: theme.warn }]}>
            {send.isPending
              ? 'Approve in your wallet…'
              : expired
                ? 'This quote has expired.'
                : `Quote valid for ${left}s`}
          </Text>
        )}

        <View style={s.row}>
          <Pressable style={s.ghost} onPress={close}>
            <Text style={s.ghostText}>Cancel</Text>
          </Pressable>
          {!b || expired || build.error ? (
            <Pressable
              style={[s.primary, (build.isFetching || send.isPending) && s.off]}
              disabled={build.isFetching || send.isPending}
              onPress={() => (send.reset(), build.refetch())}
            >
              <Text style={s.primaryText}>Refresh quote</Text>
            </Pressable>
          ) : (
            <Pressable
              style={[s.primary, (build.isFetching || send.isPending) && s.off]}
              disabled={build.isFetching || send.isPending}
              onPress={() => send.mutate({ card, build: b }, { onSuccess: onSent })}
            >
              <Text style={s.primaryText}>Confirm</Text>
            </Pressable>
          )}
        </View>
        {onTwap && !send.isPending && (
          <Pressable style={{ alignItems: 'center', paddingVertical: 4 }} onPress={() => onTwap(card)}>
            <Text style={s.link}>Split into smaller swaps over time (TWAP)</Text>
          </Pressable>
        )}
      </SafeAreaView>
    </Modal>
  )
}

function Row({ label, value, strong, warn }: { label: string; value: string; strong?: boolean; warn?: boolean }) {
  return (
    <View style={s.row}>
      <Text style={s.muted}>{label}</Text>
      <Text style={[s.value, strong && s.strong, warn && { color: theme.warn }]} numberOfLines={2}>
        {value}
      </Text>
    </View>
  )
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    maxHeight: '85%',
    backgroundColor: theme.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 20,
    gap: 12,
  },
  title: { color: theme.text, fontSize: 20, fontWeight: '800' },
  muted: { color: theme.muted, fontSize: 13 },
  danger: { color: theme.danger, fontSize: 13 },
  warn: { color: theme.warn, fontSize: 12 },
  loading: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  leg: { backgroundColor: theme.bg, borderRadius: 14, borderWidth: 1, borderColor: theme.line, padding: 14, gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  value: { color: theme.text, fontSize: 13, flexShrink: 1, textAlign: 'right' },
  strong: { fontSize: 15, fontWeight: '700' },
  primary: {
    flex: 1,
    backgroundColor: theme.accent,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  off: { opacity: 0.4 },
  primaryText: { color: theme.bg, fontSize: 15, fontWeight: '800' },
  ghost: { borderWidth: 1, borderColor: theme.line, borderRadius: 12, paddingHorizontal: 20, paddingVertical: 14 },
  ghostText: { color: theme.text, fontSize: 15 },
  link: { color: theme.accent, fontSize: 13, fontWeight: '600' },
})
