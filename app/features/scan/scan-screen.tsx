import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Linking, Pressable, RefreshControl, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { ellipsify } from '@/utils/ellipsify'
import { theme } from '@/constants/theme'
import { depth } from '@/features/terrain/asset-search'
import { explain } from '@/features/net/errors'
import { staleNote } from '@/features/net/stale'
import { useWatch } from '@/features/watch/watch'
import { useWalletScan } from './use-wallet-scan'
import type { Holding } from './scan-types'

const usd = (n: number) =>
  n === 0
    ? '$0.00'
    : n >= 1000
      ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
      : `$${n.toFixed(n >= 1 ? 2 : 4)}`

export function ScanScreen({ owner, onBack }: { owner: string; onBack?: () => void }) {
  const { disconnect } = useMobileWallet()
  const { watched, stop } = useWatch()
  const scan = useWalletScan(owner)
  const [pulling, setPulling] = useState(false)
  // forgetting the wallet only touches this phone, so there is nothing to report if it fails
  const onDisconnect = () => void disconnect().catch(() => {})
  const old = staleNote(!!scan.data?.stale || scan.isRefetchError, scan.data?.scannedAt)

  return (
    <View style={s.screen}>
      <View style={s.header}>
        <View style={{ flexShrink: 1 }}>
          <Text style={s.brand}>TILT</Text>
          <Text style={s.muted} numberOfLines={1}>
            {watched ? 'Viewing ' : ''}
            {ellipsify(owner, 4)}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {onBack && (
            <Pressable onPress={onBack} style={s.ghostBtn}>
              <Text style={s.ghostBtnText}>Terrain</Text>
            </Pressable>
          )}
          <Pressable onPress={watched ? stop : onDisconnect} style={s.ghostBtn}>
            <Text style={s.ghostBtnText}>{watched ? 'Stop viewing' : 'Disconnect'}</Text>
          </Pressable>
        </View>
      </View>

      {scan.isLoading ? (
        <View style={s.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={s.muted}>Scanning SPL + Token-2022 holdings…</Text>
        </View>
      ) : scan.error && !scan.data ? (
        <View style={s.center}>
          <Text style={s.danger}>{explain((scan.error as Error).message)}</Text>
          <Pressable onPress={() => scan.refetch()} style={s.ghostBtn}>
            <Text style={s.ghostBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : scan.data ? (
        <FlatList
          data={scan.data.holdings}
          keyExtractor={(h) => h.mint}
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={() => {
                setPulling(true)
                scan.refetch().finally(() => setPulling(false))
              }}
              colors={[theme.accent]}
              progressBackgroundColor={theme.card}
              tintColor={theme.accent}
            />
          }
          ListHeaderComponent={
            <View style={s.summary}>
              <Text style={s.muted}>Exit value</Text>
              <Text style={s.total}>{usd(scan.data.totals.exitUsd)}</Text>
              {scan.data.totals.quotedUsd - scan.data.totals.exitUsd > 1 && (
                <Text style={s.muted}>{usd(scan.data.totals.quotedUsd)} quoted · after slippage to exit</Text>
              )}
              <View style={s.chips}>
                {old && <Chip label={old} tone="warn" />}
                <Chip label={`${scan.data.counts.holdings} holdings`} />
                {scan.data.counts.illiquid > 0 && <Chip label={`${scan.data.counts.illiquid} illiquid`} tone="warn" />}
                {scan.data.dust.count > 0 && <Chip label={`+${scan.data.dust.count} other / dust`} tone="dark" />}
              </View>
            </View>
          }
          ListEmptyComponent={
            <Text style={[s.muted, { paddingVertical: 24 }]}>
              {scan.data.dust.count > 0
                ? 'Everything here is dust: worth under $1, or in a pool too small to sell into.'
                : 'This wallet holds no tokens yet.'}
            </Text>
          }
          renderItem={({ item }) => <HoldingRow h={item} />}
          ItemSeparatorComponent={() => <View style={s.sep} />}
        />
      ) : null}
    </View>
  )
}

/** A stablecoin's deepest pool is often named after whatever trades against it, which says nothing about the holding. */
const poolName = (h: Holding) => (h.pool?.name.startsWith(h.symbol) ? `${h.pool.name} · ` : '')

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
        </View>
        <Text style={s.muted} numberOfLines={1}>
          {h.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })} ·{' '}
          {h.pool ? `${poolName(h)}${depth(h.pool.reserveUsd)} depth` : 'no pool'}
        </Text>
        {h.warning && (
          <Text style={s.warn} numberOfLines={2}>
            {h.warning}
          </Text>
        )}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={s.value}>{usd(h.exitUsd)}</Text>
        {h.illiquid && <Text style={s.strike}>{usd(h.quotedUsd)}</Text>}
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
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 12 },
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
  strike: { color: theme.muted, fontSize: 11, textDecorationLine: 'line-through' },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: theme.line },
  ghostBtn: { borderWidth: 1, borderColor: theme.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  ghostBtnText: { color: theme.text, fontSize: 13 },
})
