import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Linking, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { ellipsify } from '@/utils/ellipsify'
import { theme } from '@/constants/theme'
import { useWalletScan } from './use-wallet-scan'
import type { Holding } from './scan-types'

const usd = (n: number) =>
  n >= 1000 ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : `$${n.toFixed(n >= 1 ? 2 : 4)}`

export function ScanScreen({ owner }: { owner: string }) {
  const { disconnect } = useMobileWallet()
  const scan = useWalletScan(owner)
  const [showDark, setShowDark] = useState(false)

  const rows = (scan.data?.holdings ?? []).filter((h) => showDark || !h.dark)

  return (
    <View style={s.screen}>
      <View style={s.header}>
        <View>
          <Text style={s.brand}>TILT</Text>
          <Text style={s.muted}>{ellipsify(owner, 6)} · mainnet</Text>
        </View>
        <Pressable onPress={() => disconnect()} style={s.ghostBtn}>
          <Text style={s.ghostBtnText}>Disconnect</Text>
        </Pressable>
      </View>

      {scan.isLoading ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={s.muted}>Scanning SPL + Token-2022 holdings…</Text>
        </View>
      ) : scan.error ? (
        <View style={s.center}>
          <Text style={s.danger}>{(scan.error as Error).message}</Text>
          <Pressable onPress={() => scan.refetch()} style={s.ghostBtn}>
            <Text style={s.ghostBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : scan.data ? (
        <FlatList
          data={rows}
          keyExtractor={(h) => h.mint}
          refreshControl={
            <RefreshControl
              refreshing={scan.isRefetching}
              onRefresh={() => void scan.refetch()}
              tintColor={theme.accent}
            />
          }
          ListHeaderComponent={
            <View style={s.summary}>
              <Text style={s.muted}>Liquid value</Text>
              <Text style={s.total}>{usd(scan.data.totalUsd)}</Text>
              {scan.data.quotedTotalUsd - scan.data.totalUsd > 1 && (
                <Text style={s.muted}>{usd(scan.data.quotedTotalUsd)} at quoted prices, capped by pool depth</Text>
              )}
              <View style={s.chips}>
                <Chip label={`${scan.data.counts.priced} priced`} />
                <Chip label={`${scan.data.counts.illiquid} illiquid`} tone="warn" />
                <Pressable onPress={() => setShowDark((v) => !v)}>
                  <Chip label={`${scan.data.counts.dark} dark ${showDark ? '▾' : '▸'}`} tone="dark" />
                </Pressable>
              </View>
            </View>
          }
          renderItem={({ item }) => <HoldingRow h={item} />}
          ItemSeparatorComponent={() => <View style={s.sep} />}
        />
      ) : null}
    </View>
  )
}

function HoldingRow({ h }: { h: Holding }) {
  return (
    <Pressable style={s.row} onPress={() => h.pool && Linking.openURL(h.pool.url)}>
      <View style={{ flex: 1 }}>
        <View style={s.rowTop}>
          <Text style={s.symbol} numberOfLines={1}>
            {h.symbol}
          </Text>
          {h.program === 'token2022' && <Chip label="T22" small />}
          {h.illiquid && <Chip label="ILLIQUID" tone="warn" small />}
          {h.dark && <Chip label="DARK" tone="dark" small />}
        </View>
        <Text style={s.muted} numberOfLines={1}>
          {h.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })} ·{' '}
          {h.pool ? `${h.pool.name} · ${usd(h.pool.reserveUsd)} depth` : 'no pool'}
        </Text>
        {h.warning && (
          <Text style={s.warn} numberOfLines={2}>
            {h.warning}
          </Text>
        )}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={s.value}>{usd(h.liquidValueUsd)}</Text>
        <Text style={s.muted}>{(h.weight * 100).toFixed(1)}%</Text>
      </View>
    </Pressable>
  )
}

function Chip({ label, tone, small }: { label: string; tone?: 'warn' | 'dark'; small?: boolean }) {
  const color = tone === 'warn' ? theme.warn : tone === 'dark' ? theme.muted : theme.accent
  return (
    <View style={[s.chip, { borderColor: color }, small && s.chipSmall]}>
      <Text style={[s.chipText, { color }, small && { fontSize: 9 }]}>{label}</Text>
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg, paddingHorizontal: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12 },
  brand: { color: theme.text, fontSize: 22, fontWeight: '800', letterSpacing: 4 },
  muted: { color: theme.muted, fontSize: 12 },
  danger: { color: theme.danger, textAlign: 'center' },
  warn: { color: theme.warn, fontSize: 11, marginTop: 2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  summary: { paddingVertical: 16, gap: 4 },
  total: { color: theme.text, fontSize: 36, fontWeight: '700' },
  chips: { flexDirection: 'row', gap: 8, marginTop: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  chipSmall: { paddingHorizontal: 5, paddingVertical: 1 },
  chipText: { fontSize: 11, fontWeight: '600' },
  row: { flexDirection: 'row', paddingVertical: 12, gap: 12 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  symbol: { color: theme.text, fontSize: 16, fontWeight: '600', maxWidth: 140 },
  value: { color: theme.text, fontSize: 15, fontWeight: '600' },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: theme.line },
  ghostBtn: { borderWidth: 1, borderColor: theme.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  ghostBtnText: { color: theme.text, fontSize: 13 },
})
