import React from 'react'
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { candleChange, candleColor } from './math'
import type { AssetRisk, Drift, MarketAsset, Timeframe } from './risk-types'
import { price, signedPct } from './market-ui'

const usd = (n: number) =>
  n >= 1000 ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : `$${n.toFixed(n >= 1 ? 2 : 4)}`
const pct = (x: number | null | undefined, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`)

export function NodeSheet({
  asset,
  tf,
  held,
  referenceUsd = 1000,
  drift,
  rhoSol,
  onClose,
}: {
  /** its candle already carries the live price as the close */
  asset: AssetRisk | MarketAsset | null
  tf: Timeframe
  /** the wallet's own position in this token, if any */
  held?: AssetRisk
  /** order size behind the market map's impact figure */
  referenceUsd?: number
  drift?: Drift
  rhoSol: number | null
  onClose: () => void
}) {
  const L = asset?.liquidity
  const candle = asset?.candle
  const change = candleChange(candle)
  return (
    <Modal visible={!!asset} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      {asset && L && (
        <View style={s.sheet}>
          <View style={s.grabber} />
          <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
            <View style={s.head}>
              <View>
                <Text style={s.symbol}>{asset.symbol}</Text>
                <Text style={s.muted}>
                  {held ? `${(held.weight * 100).toFixed(1)}% of your portfolio` : 'Not in your portfolio'}
                </Text>
              </View>
              {'kind' in asset ? (
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={s.big}>{price(asset.priceUsd)}</Text>
                </View>
              ) : (
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={s.big}>{usd(asset.exitUsd)}</Text>
                  {asset.quotedUsd - asset.exitUsd > 0.5 && <Text style={s.strike}>{usd(asset.quotedUsd)} quoted</Text>}
                </View>
              )}
            </View>

            {candle && (
              <View style={s.card}>
                <View style={s.ohlcRow}>
                  <Text style={s.cardTitle}>{tf} CANDLE</Text>
                  <Text style={[s.statValue, { color: candleColor(change) }]}>{signedPct(change)}</Text>
                </View>
                <View style={s.ohlcRow}>
                  {(
                    [
                      ['Open', candle.o],
                      ['High', candle.h],
                      ['Low', candle.l],
                      ['Close (live)', candle.c],
                    ] as const
                  ).map(([label, v]) => (
                    <View key={label} style={{ gap: 2 }}>
                      <Text style={s.muted}>{label}</Text>
                      <Text style={s.ohlc}>{price(v)}</Text>
                    </View>
                  ))}
                </View>
                {candle.bars === 0 && <Text style={s.muted}>No trades in this window; showing the last price.</Text>}
              </View>
            )}

            {asset.lowConfidence && (
              <Text style={s.badge}>Low confidence: fewer than 30 traded bars in this window</Text>
            )}

            <View style={s.grid}>
              <Stat label="Volatility (ann.)" value={pct(asset.volAnn, 0)} />
              <Stat label="ρ to SOL" value={rhoSol == null ? '—' : rhoSol.toFixed(2)} />
              <Stat label="Volume momentum" value={asset.momentum == null ? '—' : `${asset.momentum.toFixed(2)}×`} />
              <Stat
                label="Liquidity health"
                value={`${L.score}/100`}
                tone={L.score >= 70 ? 'good' : L.score >= 40 ? 'warn' : 'bad'}
              />
              <Stat
                label={'kind' in asset ? `Impact of a ${usd(referenceUsd)} order` : `Exit impact (${L.impactSource})`}
                value={pct(L.impact, 2)}
              />
              <Stat label="Pool depth" value={usd(L.reserveUsd)} />
              <Stat label="Reserve Δ 1h" value={pct(L.reserveChange['1h'])} />
              <Stat label="Reserve Δ 24h" value={pct(L.reserveChange['24h'])} />
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Safe max order (≤1% impact)</Text>
              <Text style={s.big}>{usd(L.safeMax.usd)}</Text>
              <Text style={s.muted}>
                {L.safeMax.source === 'jupiter'
                  ? `Verified with ${L.safeMax.quotes} Jupiter quote${L.safeMax.quotes === 1 ? '' : 's'}`
                  : L.safeMax.source === 'pending'
                    ? 'Estimated from pool depth · live Jupiter check running'
                    : 'Estimated from pool depth'}
              </Text>
            </View>

            {asset.pulse && (
              <View style={s.card}>
                <Text style={s.cardTitle}>5m pulse</Text>
                <Text style={s.muted}>
                  Price {pct(asset.pulse.priceChange5m, 2)} · liquidity {pct(asset.pulse.reserveChange5m, 2)}
                </Text>
              </View>
            )}

            {drift && (
              <View style={s.card}>
                <Text style={s.cardTitle}>xStock drift {drift.marketClosed ? '· US market closed' : ''}</Text>
                <Text style={[s.big, { color: drift.flagged ? theme.warn : theme.text }]}>{pct(drift.drift, 2)}</Text>
                <Text style={s.muted}>
                  DEX {drift.dexPriceUsd == null ? '—' : usd(drift.dexPriceUsd)} vs aggregated{' '}
                  {drift.cgPriceUsd == null ? '—' : usd(drift.cgPriceUsd)}
                </Text>
              </View>
            )}

            {asset.pool && (
              <Pressable style={s.link} onPress={() => Linking.openURL(asset.pool!.url)}>
                <Text style={s.linkText}>
                  {asset.pool.name} on {asset.pool.dex ?? 'DEX'} ↗
                </Text>
              </Pressable>
            )}
          </ScrollView>
        </View>
      )}
    </Modal>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'warn' | 'bad' }) {
  const color =
    tone === 'good' ? theme.accent : tone === 'warn' ? theme.warn : tone === 'bad' ? theme.danger : theme.text
  return (
    <View style={s.stat}>
      <Text style={s.muted}>{label}</Text>
      <Text style={[s.statValue, { color }]}>{value}</Text>
    </View>
  )
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '75%',
    backgroundColor: theme.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: theme.line,
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.line,
    marginBottom: 12,
  },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  symbol: { color: theme.text, fontSize: 24, fontWeight: '800' },
  big: { color: theme.text, fontSize: 22, fontWeight: '700' },
  strike: { color: theme.muted, fontSize: 12, textDecorationLine: 'line-through' },
  muted: { color: theme.muted, fontSize: 12 },
  badge: { color: theme.warn, fontSize: 12, borderWidth: 1, borderColor: theme.warn, borderRadius: 8, padding: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  stat: { width: '50%', gap: 2 },
  statValue: { fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: theme.bg, borderRadius: 14, padding: 14, gap: 4, borderWidth: 1, borderColor: theme.line },
  ohlcRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ohlc: { color: theme.text, fontSize: 14, fontWeight: '600' },
  cardTitle: { color: theme.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  link: { paddingVertical: 10 },
  linkText: { color: theme.accent, fontSize: 14, fontWeight: '600' },
})
