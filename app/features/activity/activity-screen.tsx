import React, { useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native'
import { Text } from '@/components/text'
import { TwapRow } from '@/features/twap/twap-ui'
import { useTwaps } from '@/features/twap/use-twap'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/features/net/api'
import { explain } from '@/features/net/errors'
import { theme } from '@/constants/theme'

type Item = { id: number; kind: string; cardId: string | null; detail: any; at: number }

export function useActivity(owner: string) {
  return useQuery({
    queryKey: ['activity', owner],
    refetchInterval: 15_000,
    queryFn: async () => (await api<{ items: Item[] }>(`/wallet/${owner}/activity`)).items,
  })
}

const LABEL: Record<string, string> = {
  built: 'Swap batch prepared',
  executed: 'Hedge executed',
  twap_created: 'TWAP scheduled',
  twap_slice: 'TWAP slice',
  twap_done: 'TWAP finished',
  twap_cancelled: 'TWAP cancelled',
  alert: 'Alert',
}

const tint = { colors: [theme.accent], progressBackgroundColor: theme.card, tintColor: theme.muted }

function Failed({ error, onRetry }: { error: Error; onRetry: () => unknown }) {
  return (
    <View style={{ alignItems: 'center', gap: 12, marginTop: 40, paddingHorizontal: 24 }}>
      <Text style={[s.muted, { color: theme.danger, textAlign: 'center' }]}>{explain(error.message)}</Text>
      <Pressable style={s.ghost} onPress={() => onRetry()}>
        <Text style={s.ghostText}>Retry</Text>
      </Pressable>
    </View>
  )
}

export type ActivityTab = 'all' | 'alerts' | 'twap'
const TABS: { id: ActivityTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'twap', label: 'TWAP' },
]

export function ActivityScreen({
  owner,
  onBack,
  initialTab = 'all',
}: {
  owner: string
  onBack: () => void
  initialTab?: ActivityTab
}) {
  const q = useActivity(owner)
  const twaps = useTwaps(owner)
  const [tab, setTab] = useState<ActivityTab>(initialTab)
  // the spinner follows the finger, not the background polling
  const [pulling, setPulling] = useState(false)
  const [twapPull, setTwapPull] = useState(false)
  const pull = (refetch: () => Promise<unknown>, set: (on: boolean) => void) => {
    set(true)
    refetch().finally(() => set(false))
  }
  const items = tab === 'alerts' ? (q.data ?? []).filter((i) => i.kind === 'alert') : (q.data ?? [])
  return (
    <View style={s.screen}>
      <View style={s.header}>
        <Text style={s.title}>Activity</Text>
        <Pressable onPress={onBack} style={s.ghost}>
          <Text style={s.ghostText}>Terrain</Text>
        </Pressable>
      </View>
      <View style={s.tabs}>
        {TABS.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} style={[s.tab, tab === t.id && s.tabOn]}>
            <Text style={[s.tabText, tab === t.id && s.tabTextOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'twap' ? (
        <ScrollView
          contentContainerStyle={{ padding: 16, gap: 10 }}
          refreshControl={
            <RefreshControl refreshing={twapPull} onRefresh={() => pull(twaps.refetch, setTwapPull)} {...tint} />
          }
        >
          {twaps.isLoading ? (
            <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} />
          ) : twaps.error && !twaps.data ? (
            <Failed error={twaps.error} onRetry={twaps.refetch} />
          ) : (twaps.data ?? []).length === 0 ? (
            <Text style={[s.muted, { textAlign: 'center', marginTop: 40 }]}>
              No TWAP plans. Swipe a TWAP card on the terrain to start one.
            </Text>
          ) : (
            (twaps.data ?? []).map((t) => <TwapRow key={t.id} owner={owner} t={t} />)
          )}
        </ScrollView>
      ) : q.isLoading ? (
        <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} />
      ) : q.error && !q.data ? (
        <Failed error={q.error} onRetry={q.refetch} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => String(i.id)}
          refreshControl={
            <RefreshControl refreshing={pulling} onRefresh={() => pull(q.refetch, setPulling)} {...tint} />
          }
          ListEmptyComponent={
            <Text style={[s.muted, { textAlign: 'center', marginTop: 40 }]}>
              {tab === 'alerts' ? 'No alerts.' : 'Nothing yet. Swipe a hedge card to start.'}
            </Text>
          }
          contentContainerStyle={{ padding: 16, gap: 10 }}
          renderItem={({ item }) => (
            <View style={s.row}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.kind}>{LABEL[item.kind] ?? item.kind}</Text>
                {item.detail?.headline ? <Text style={s.muted}>{item.detail.headline}</Text> : null}
                {item.detail?.message ? <Text style={s.muted}>{item.detail.message}</Text> : null}
                {(item.detail?.statuses ?? []).map((st: { sig: string; status: string }) => (
                  <Pressable key={st.sig} onPress={() => Linking.openURL(`https://solscan.io/tx/${st.sig}`)}>
                    <Text style={[s.sig, st.status === 'failed' && { color: theme.danger }]}>
                      {st.sig.slice(0, 8)}…{st.sig.slice(-6)} · {st.status} ↗
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={s.muted}>{new Date(item.at).toLocaleString()}</Text>
            </View>
          )}
        />
      )}
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
  title: { color: theme.text, fontSize: 22, fontWeight: '800' },
  ghost: { borderWidth: 1, borderColor: theme.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  ghostText: { color: theme.text },
  row: {
    backgroundColor: theme.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 12,
    flexDirection: 'row',
    gap: 8,
  },
  kind: { color: theme.text, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 12 },
  sig: { color: theme.accent, fontSize: 12 },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16 },
  tab: { borderWidth: 1, borderColor: theme.line, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4 },
  tabOn: { backgroundColor: theme.accent, borderColor: theme.accent },
  tabText: { color: theme.muted, fontSize: 12, fontWeight: '600' },
  tabTextOn: { color: theme.bg },
})
