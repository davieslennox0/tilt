import { fetchData } from '@/features/net/fetch-data'
import React, { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { Text } from '@/components/text'
import { useQuery } from '@tanstack/react-query'
import { SafeAreaView } from 'react-native-safe-area-context'
import { AppConfig } from '@/constants/app-config'
import { font, theme } from '@/constants/theme'
import { price } from './market-ui'
import { MAX_PICKS } from './use-picks'

export type ListedAsset = {
  mint: string
  symbol: string
  name: string
  kind: 'xstock' | 'crypto'
  priceUsd: number | null
  reserveUsd: number
}

const depth = (n: number) =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}k`

function useAssetSearch(q: string, enabled: boolean) {
  return useQuery({
    queryKey: ['asset-search', q],
    enabled,
    staleTime: 5 * 60_000,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<ListedAsset[]> => {
      const res = await fetchData(`${AppConfig.apiUrl}/market/search?q=${encodeURIComponent(q)}`)
      if (!res.ok) throw new Error('Search is unavailable right now.')
      return (await res.json()).assets
    },
  })
}

/** Browse or type to find any listed Solana asset; choosing one puts it on the terrain. */
export function AssetSearch({
  visible,
  onMap,
  picks,
  onView,
  onRemove,
  onClose,
}: {
  visible: boolean
  onMap: Set<string>
  picks: string[]
  onView: (a: ListedAsset) => void
  onRemove: (mint: string) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250)
    return () => clearTimeout(t)
  }, [text])
  // the field starts empty each time the sheet opens
  useEffect(() => {
    if (!visible) setText('')
  }, [visible])
  const search = useAssetSearch(q, visible)
  // never show the previous word's matches as if they answered this one
  const typing = text.trim() !== q || (search.isPlaceholderData && search.isFetching)
  const full = picks.length >= MAX_PICKS

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.screen}>
        <View style={s.bar}>
          <TextInput
            style={s.input}
            // no `value`: echoing each letter back to the field scrambles fast typing when the phone is busy
            onChangeText={setText}
            placeholder="Search tokens and stocks"
            placeholderTextColor={theme.muted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search assets"
          />
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={s.link}>Done</Text>
          </Pressable>
        </View>
        <Text style={s.note}>
          {full
            ? `You've added ${MAX_PICKS} assets, the most the map can hold. Remove one to add another.`
            : q
              ? 'Tap an asset to view it on the terrain.'
              : 'Popular Solana assets, then stocks. Tap one to view it on the terrain.'}
        </Text>
        {search.isLoading || typing ? (
          <View style={s.center}>
            <ActivityIndicator color={theme.accent} />
          </View>
        ) : search.error ? (
          <Pressable style={s.center} onPress={() => search.refetch()}>
            <Text style={s.muted}>{(search.error as Error).message} Tap to retry.</Text>
          </Pressable>
        ) : (
          <FlatList
            data={search.data}
            keyExtractor={(a) => a.mint}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 24 }}
            ListEmptyComponent={
              <Text style={[s.muted, { textAlign: 'center', padding: 24 }]}>
                No listed asset with enough liquidity matches “{q}”.
              </Text>
            }
            renderItem={({ item: a }) => {
              const picked = picks.includes(a.mint)
              const blocked = full && !onMap.has(a.mint)
              return (
                <Pressable style={[s.row, blocked && { opacity: 0.4 }]} disabled={blocked} onPress={() => onView(a)}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.symbol}>{a.symbol}</Text>
                    <Text style={s.muted} numberOfLines={1}>
                      {a.name}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={s.price}>{price(a.priceUsd)}</Text>
                    <Text style={s.muted}>{depth(a.reserveUsd)} pool</Text>
                  </View>
                  {picked ? (
                    <Pressable hitSlop={8} style={s.tag} onPress={() => onRemove(a.mint)}>
                      <Text style={[s.tagText, { color: theme.danger }]}>Remove</Text>
                    </Pressable>
                  ) : (
                    <View style={s.tag}>
                      <Text style={s.tagText}>{onMap.has(a.mint) ? 'View' : 'Add'}</Text>
                    </View>
                  )}
                </Pressable>
              )
            }}
          />
        )}
      </SafeAreaView>
    </Modal>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingTop: 12 },
  input: {
    flex: 1,
    fontFamily: font.ui,
    color: theme.text,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  link: { color: theme.accent, fontSize: 15, fontWeight: '700' },
  note: { color: theme.muted, fontSize: 12, paddingHorizontal: 16, paddingVertical: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  muted: { color: theme.muted, fontSize: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.line,
  },
  symbol: { color: theme.text, fontSize: 15, fontWeight: '800' },
  price: { color: theme.text, fontSize: 14, fontWeight: '600' },
  tag: { width: 62, alignItems: 'flex-end', paddingVertical: 6 },
  tagText: { color: theme.accent, fontSize: 13, fontWeight: '700' },
})
