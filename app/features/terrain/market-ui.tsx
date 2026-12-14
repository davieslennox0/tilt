import React from 'react'
import { FlatList, Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { theme } from '@/constants/theme'
import { small } from '@/features/copilot/format'
import type { Drift, MarketAsset } from './risk-types'

export type Mode = 'market' | 'portfolio'
export type MarketFilter = 'all' | 'xstock' | 'crypto'

export const price = (n: number | null) =>
  n == null
    ? '—'
    : `$${n >= 1 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : small(n, 3)}`
export const signedPct = (x: number | null) => (x == null ? '—' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`)

/** Segmented control. */
export function Tabs<T extends string>({
  value,
  options,
  onChange,
  small,
}: {
  value: T
  options: { id: T; label: string }[]
  onChange: (v: T) => void
  small?: boolean
}) {
  return (
    <View style={s.tabs} accessibilityRole="tablist">
      {options.map((o) => (
        <Pressable
          key={o.id}
          accessibilityRole="tab"
          accessibilityState={{ selected: o.id === value }}
          onPress={() => onChange(o.id)}
          style={[s.tab, small && s.tabSmall, o.id === value && s.tabOn]}
        >
          <Text style={[s.tabText, small && { fontSize: 12 }, o.id === value && s.tabTextOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** Every token on the map, so small nodes are still easy to open. */
export function MarketStrip({
  assets,
  held,
  drift,
  driftOnly,
  onSelect,
}: {
  assets: MarketAsset[]
  held: Set<string>
  /** each stock's gap to CoinGecko's price; a gap past 0.5% replaces the liquidity line */
  drift?: Drift[]
  /** show the gap on every card, however small */
  driftOnly?: boolean
  onSelect: (mint: string) => void
}) {
  return (
    <FlatList
      horizontal
      style={{ flexGrow: 0 }}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.strip}
      data={assets}
      keyExtractor={(a) => a.mint}
      renderItem={({ item: a }) => (
        <Pressable style={s.card} onPress={() => onSelect(a.mint)}>
          <View style={s.row}>
            <Text style={s.symbol} numberOfLines={1}>
              {a.symbol}
            </Text>
            {held.has(a.mint) && <Text style={s.held}>HELD</Text>}
          </View>
          <Text style={s.price}>{price(a.priceUsd)}</Text>
          <Text
            style={[s.small, { color: a.change == null ? theme.muted : a.change >= 0 ? theme.accent : theme.danger }]}
          >
            {signedPct(a.change)}
          </Text>
          <Text style={s.small}>Vol {a.volAnn == null ? '—' : `${Math.round(a.volAnn * 100)}%`}</Text>
          <LastLine asset={a} drift={drift?.find((x) => x.mint === a.mint)} driftOnly={driftOnly} />
        </Pressable>
      )}
    />
  )
}

function LastLine({ asset, drift, driftOnly }: { asset: MarketAsset; drift?: Drift; driftOnly?: boolean }) {
  return driftOnly || drift?.flagged ? (
    <Text style={[s.small, { color: theme.warn }]}>Drift {signedPct(drift?.drift ?? null)}</Text>
  ) : (
    <Text style={s.small}>Liquidity {asset.liquidity.score}</Text>
  )
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', backgroundColor: theme.card, borderRadius: 999, padding: 3 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 999 },
  tabSmall: { paddingVertical: 6 },
  tabOn: { backgroundColor: theme.line },
  tabText: { color: theme.muted, fontSize: 14, fontWeight: '700' },
  tabTextOn: { color: theme.text },
  strip: { paddingHorizontal: 12, gap: 8, paddingBottom: 12 },
  card: {
    width: 124,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 14,
    padding: 12,
    gap: 2,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  symbol: { color: theme.text, fontSize: 14, fontWeight: '800', flexShrink: 1 },
  held: { color: theme.accent, fontSize: 9, fontWeight: '800' },
  price: { color: theme.text, fontSize: 14, fontWeight: '600' },
  small: { color: theme.muted, fontSize: 12 },
})
