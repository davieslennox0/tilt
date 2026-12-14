import React, { useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Text } from '@/components/text'
import { theme } from '@/constants/theme'
import { explain } from '@/features/net/errors'
import { amount, percent } from './format'
import type { Card } from './copilot-types'
import { useSimulation } from './use-copilot'

/** Runs the card's real transactions against mainnet without signing or sending them, and shows what came back. */
export function SimulateSheet({ owner, card, onClose }: { owner: string; card: Card; onClose: () => void }) {
  const [mode, setMode] = useState(card.mode)
  const sim = useSimulation(owner, card, mode)
  const r = sim.isFetching ? undefined : sim.data
  const symbols = new Map([...card.legs.sells, ...card.legs.buys].map((l) => [l.mint, l.symbol]))
  const sym = (mint: string) => symbols.get(mint) ?? `${mint.slice(0, 4)}…`
  const failed = !sim.isFetching && !!sim.error
  const some = !!r && r.errors.length > 0
  const gap = r?.schedule ? Math.round(r.schedule.intervalMs / 60_000) : 0

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} accessibilityLabel="Close" onPress={onClose} />
      <SafeAreaView edges={['bottom']} style={s.sheet}>
        <Text style={s.title}>
          {sim.isFetching
            ? 'Simulating…'
            : failed
              ? '❌ Simulation didn’t pass'
              : some
                ? `⚠️ ${r!.legs.length} of ${r!.legs.length + r!.errors.length} swaps passed`
                : '✅ Simulation passed'}
        </Text>
        <Text style={s.muted}>{card.headline}</Text>

        {sim.isFetching ? (
          <View style={s.loading}>
            <ActivityIndicator color={theme.accent} />
            <Text style={s.muted}>Building the real transaction and running it on mainnet…</Text>
          </View>
        ) : failed ? (
          <Text style={s.danger}>{explain((sim.error as Error).message)}</Text>
        ) : r ? (
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 10 }}>
            {r.schedule && (
              <View style={s.leg}>
                <Text style={s.strong}>
                  {r.schedule.slices} slices, one every {gap} min
                </Text>
                <View style={s.slices}>
                  {Array.from({ length: r.schedule.slices }, (_, i) => (
                    <Text key={i} style={[s.slice, i === 0 && { color: theme.accent, borderColor: theme.accent }]}>
                      {i === 0 ? '1 · now' : `${i + 1} · +${i * gap} min`}
                    </Text>
                  ))}
                </View>
                <Text style={s.muted}>Slice 1 was simulated. Each later slice gets its own fresh quote.</Text>
              </View>
            )}
            {r.legs.map((l) => (
              <View key={`${l.inputMint}-${l.outputMint}`} style={s.leg}>
                <Row
                  label={r.schedule ? 'Slice 1 sells' : 'Sells'}
                  value={`${amount(l.inAmount, r.decimals[l.inputMint])} ${sym(l.inputMint)}`}
                  strong
                />
                <Row
                  label="Expected back"
                  value={`${amount(l.outAmount, r.decimals[l.outputMint])} ${sym(l.outputMint)}`}
                  strong
                />
                <Row
                  label="At least"
                  value={`${amount(l.minOutAmount, r.decimals[l.outputMint])} ${sym(l.outputMint)}`}
                />
                <Row label="Price impact" value={percent(l.impactBps)} warn={l.impactBps >= 100} />
                <Row label="Slippage cap" value={percent(l.slippageBps)} />
                {l.driftBps ? (
                  <Text style={s.warn}>
                    Includes {percent(l.driftBps)} of xStock drift from CoinGecko&apos;s price.
                  </Text>
                ) : null}
                <Row label="Compute units" value={l.cu.toLocaleString('en-US')} />
                <Row label="Transaction size" value={`${l.bytes.toLocaleString('en-US')} of 1,232 bytes`} />
                <Row label="Route" value={l.route.join(' → ') || '—'} />
              </View>
            ))}
            {r.errors.map((e, i) => (
              <Text key={i} style={s.warn}>
                Didn&apos;t pass: {sym(e.inputMint)}
                {e.outputMint ? ` → ${sym(e.outputMint)}` : ''}. {explain(e.error)}
              </Text>
            ))}
          </ScrollView>
        ) : null}

        <Text style={s.muted}>Nothing was signed or sent.</Text>
        <View style={s.row}>
          <Pressable style={s.ghost} accessibilityRole="button" onPress={onClose}>
            <Text style={s.ghostText}>Done</Text>
          </Pressable>
          <Pressable
            style={[s.primary, sim.isFetching && { opacity: 0.4 }]}
            accessibilityRole="button"
            disabled={sim.isFetching}
            onPress={() => sim.refetch()}
          >
            <Text style={s.primaryText}>Run again</Text>
          </Pressable>
        </View>
        {!card.buy && !sim.isFetching && (
          <Pressable
            style={{ alignItems: 'center', paddingVertical: 4 }}
            accessibilityRole="button"
            onPress={() => setMode(mode === 'twap' ? 'instant' : 'twap')}
          >
            <Text style={s.link}>
              {mode === 'twap' ? 'Simulate it as one swap' : 'Simulate it in slices over time (TWAP)'}
            </Text>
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
  danger: { color: theme.danger, fontSize: 14, lineHeight: 20 },
  warn: { color: theme.warn, fontSize: 12 },
  loading: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  leg: { backgroundColor: theme.bg, borderRadius: 14, borderWidth: 1, borderColor: theme.line, padding: 14, gap: 6 },
  slices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  slice: {
    color: theme.muted,
    fontSize: 12,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  value: { color: theme.text, fontSize: 13, flexShrink: 1, textAlign: 'right' },
  strong: { color: theme.text, fontSize: 15, fontWeight: '700' },
  primary: { flex: 1, backgroundColor: theme.accent, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: theme.bg, fontSize: 15, fontWeight: '800' },
  ghost: { borderWidth: 1, borderColor: theme.line, borderRadius: 12, paddingHorizontal: 20, paddingVertical: 14 },
  ghostText: { color: theme.text, fontSize: 15 },
  link: { color: theme.accent, fontSize: 13, fontWeight: '600' },
})
