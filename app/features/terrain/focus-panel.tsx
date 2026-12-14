import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { Text } from '@/components/text'
import * as Haptics from 'expo-haptics'
import { font, theme } from '@/constants/theme'
import { ConfirmSheet } from '@/features/copilot/confirm-sheet'
import { SimulateSheet } from '@/features/copilot/simulate-sheet'
import { useWatch } from '@/features/watch/watch'
import { CopilotStrip } from '@/features/copilot/copilot-strip'
import type { Card } from '@/features/copilot/copilot-types'
import { ConnectButton } from '@/features/scan/connect-button'
import { candleChange, candleColor } from './math'
import { price, signedPct } from './market-ui'
import type { AssetRisk, Drift, MarketAsset, Timeframe } from './risk-types'
import { useImpact, usePnl } from './use-focus'

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const SIZES = [5, 25, 100]
const MAX_BUY = 10_000
const usd = (n: number) => {
  const cents = Math.abs(n) >= 1000 || Number.isInteger(n) ? 0 : 2
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents })}`
}
const pct = (x: number | null | undefined, d = 2) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`)
const short = (n: number) => (n >= 1000 ? `$${n / 1000}K` : `$${n}`)

/** Everything about the focused asset, in place of the asset cards. */
export function FocusPanel({
  owner,
  asset,
  tf,
  held,
  drift,
  marketClosed,
  rhoSol,
  onTwap,
  onBack,
}: {
  owner?: string
  /** its candle already carries the live price as the close */
  asset: AssetRisk | MarketAsset
  tf: Timeframe
  /** the wallet's own position in this token, if any */
  held?: AssetRisk
  /** set for xStocks */
  drift?: Drift
  marketClosed: boolean
  rhoSol: number | null
  onTwap: (c: Card) => void
  onBack: () => void
}) {
  const [view, setView] = useState<'info' | 'buy' | 'hedge'>('info')
  const [sent, setSent] = useState(false)
  const impact = useImpact(asset.mint)
  const pnl = usePnl(owner, asset.mint, !!held)
  const readOnly = !!useWatch().watched
  const L = asset.liquidity
  const c = asset.candle
  const change = candleChange(c)
  // CoinGecko's own PnL covers everything the wallet ever traded, so work out this position's from the average buy
  const avgBuy = pnl.data?.avgBuyUsd
  const unrealized = held && avgBuy != null && c && c.c > 0 ? held.exitUsd * (1 - avgBuy / c.c) : null

  return (
    <View style={s.panel}>
      <View style={s.row}>
        <View style={{ flexShrink: 1 }}>
          <Text style={s.symbol} numberOfLines={1}>
            {asset.symbol}
          </Text>
          <Text style={s.muted}>
            {held ? `${(held.weight * 100).toFixed(1)}% of ${readOnly ? 'this' : 'your'} portfolio` : `${tf} candles`}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={s.price}>{price(c?.c ?? ('priceUsd' in asset ? asset.priceUsd : null))}</Text>
          <Text style={[s.change, { color: candleColor(change) }]}>{signedPct(change)}</Text>
        </View>
      </View>

      {view === 'hedge' && owner ? (
        <CopilotStrip owner={owner} tf={tf} mint={asset.mint} onTwap={onTwap} />
      ) : view === 'buy' && owner ? (
        <Buy owner={owner} mint={asset.mint} symbol={asset.symbol} onSent={() => (setSent(true), setView('info'))} />
      ) : (
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 10 }} showsVerticalScrollIndicator={false}>
          {sent && <Text style={s.good}>Swap sent. Check Activity for its status.</Text>}
          <View style={s.grid}>
            <Stat label="Volatility" value={pct(asset.volAnn, 0)} />
            <Stat
              label="Liquidity"
              value={`${L.score}/100`}
              color={L.score >= 70 ? theme.accent : L.score >= 40 ? theme.warn : theme.danger}
            />
            <Stat label="Safe max order" value={usd(Math.round(L.safeMax.usd))} />
            {(impact.data ?? SIZES_PENDING).map((x) => (
              <Stat
                key={x.usd}
                label={`Sell ${short(x.usd)}`}
                value={x.impact == null ? (impact.isLoading ? '…' : '—') : `−${pct(x.impact)}`}
                color={x.impact != null && x.impact >= 0.01 ? theme.warn : undefined}
              />
            ))}
            {held && (
              <>
                <Stat label="Avg buy" value={pnl.isLoading ? '…' : price(pnl.data?.avgBuyUsd ?? null)} />
                <Stat
                  label="Unrealized PnL"
                  value={pnl.isLoading ? '…' : unrealized == null ? '—' : signedUsd(unrealized)}
                  color={unrealized == null ? undefined : unrealized >= 0 ? theme.accent : theme.danger}
                />
                <Stat label={readOnly ? 'Holds' : 'You hold'} value={usd(held.exitUsd)} />
              </>
            )}
            {drift && (
              <>
                <Stat
                  label="xStock drift"
                  value={drift.drift == null ? '—' : signedPct(drift.drift)}
                  color={drift.flagged ? theme.warn : undefined}
                />
                <Stat
                  label="US market"
                  value={marketClosed ? 'Closed' : 'Open'}
                  color={marketClosed ? theme.warn : theme.accent}
                />
              </>
            )}
            {asset.symbol !== 'SOL' && <Stat label="ρ to SOL" value={rhoSol == null ? '—' : rhoSol.toFixed(2)} />}
          </View>
          {c && (
            <Text style={s.muted}>
              O {price(c.o)} · H {price(c.h)} · L {price(c.l)} · C {price(c.c)}
            </Text>
          )}
          {drift?.flagged && drift.drift != null && (
            <Text style={[s.muted, { color: theme.warn }]}>
              {marketClosed ? 'Off-hours drift' : 'Drift'}: trades {pct(Math.abs(drift.drift))}{' '}
              {drift.drift > 0 ? 'above' : 'below'} CoinGecko&apos;s price, so swaps use a wider slippage guardrail.
            </Text>
          )}
          {asset.lowConfidence && (
            <Text style={[s.muted, { color: theme.warn }]}>Few trades in this window, so treat these as rough.</Text>
          )}
        </ScrollView>
      )}

      <View style={s.row}>
        <Pressable
          style={s.ghost}
          accessibilityRole="button"
          onPress={() => (view === 'info' ? onBack() : setView('info'))}
        >
          <Text style={s.ghostText}>Back</Text>
        </Pressable>
        {!owner ? (
          <View style={{ flex: 1 }}>
            <ConnectButton />
          </View>
        ) : view === 'info' ? (
          <>
            <Pressable
              style={[s.ghost, { flex: 1 }, !held && { opacity: 0.4 }]}
              accessibilityRole="button"
              accessibilityHint={held ? undefined : 'Not held in this wallet'}
              disabled={!held}
              onPress={() => setView('hedge')}
            >
              <Text style={s.ghostText}>Hedge</Text>
            </Pressable>
            {asset.mint !== USDC && (
              <Pressable style={s.primary} accessibilityRole="button" onPress={() => (setSent(false), setView('buy'))}>
                <Text style={s.primaryText}>Buy</Text>
              </Pressable>
            )}
          </>
        ) : null}
      </View>
    </View>
  )
}

const SIZES_PENDING = [100, 1_000, 10_000].map((usd) => ({ usd, impact: null }))
const signedUsd = (n: number) => `${n >= 0 ? '+' : '−'}${usd(Math.abs(n))}`

/** Pick an amount, then review the quote in the same confirm sheet hedges use. */
function Buy({ owner, mint, symbol, onSent }: { owner: string; mint: string; symbol: string; onSent: () => void }) {
  const [text, setText] = useState(String(SIZES[0]))
  const [card, setCard] = useState<Card | null>(null)
  const readOnly = !!useWatch().watched
  const amount = Number(text)
  const ok = Number.isFinite(amount) && amount >= 1 && amount <= MAX_BUY
  const review = () =>
    setCard({
      id: `buy-${mint.slice(0, 8)}-${amount}`,
      headline: `Buy ${usd(amount)} of ${symbol}`,
      why: '',
      action: { sells: [{ mint: USDC, pct: 100 }], buys: [{ mint, weight: 1 }] },
      mode: 'instant',
      est_impact_bps: 0,
      est_vol_reduction_pct: 0,
      source: 'rules',
      legs: {
        sells: [{ mint: USDC, symbol: 'USDC', pct: 100, usd: amount }],
        buys: [{ mint, symbol, weight: 1 }],
      },
      projectedVolAnn: { before: null, after: null },
      buy: { mint, usd: amount },
    })
  return (
    <View style={{ gap: 12 }}>
      <Text style={s.muted}>
        Spend USDC from {readOnly ? 'this' : 'your'} wallet, {usd(1)} to {usd(MAX_BUY)}
      </Text>
      <View style={s.row}>
        {SIZES.map((n) => (
          <Pressable
            key={n}
            style={[s.chip, amount === n && { borderColor: theme.accent }]}
            accessibilityRole="button"
            accessibilityState={{ selected: amount === n }}
            onPress={() => setText(String(n))}
          >
            <Text style={s.ghostText}>${n}</Text>
          </Pressable>
        ))}
        <TextInput
          style={s.input}
          value={text}
          onChangeText={setText}
          maxFontSizeMultiplier={1.2}
          keyboardType="decimal-pad"
          selectTextOnFocus
          accessibilityLabel="Amount in USDC"
        />
      </View>
      <Pressable
        style={[s.primary, { flex: 0 }, !ok && { opacity: 0.4 }]}
        disabled={!ok}
        accessibilityRole="button"
        onPress={review}
      >
        <Text style={s.primaryText}>{readOnly ? 'Simulate' : 'Review swap'}</Text>
      </Pressable>
      {card && readOnly ? (
        <SimulateSheet key={card.id} owner={owner} card={card} onClose={() => setCard(null)} />
      ) : card ? (
        <ConfirmSheet
          key={card.id}
          owner={owner}
          card={card}
          onSent={() => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
            setCard(null)
            onSent()
          }}
          onClose={() => setCard(null)}
        />
      ) : null}
    </View>
  )
}

function Stat({ label, value, color = theme.text }: { label: string; value: string; color?: string }) {
  return (
    <View style={s.stat}>
      <Text style={s.label}>{label}</Text>
      <Text style={[s.value, { color }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  )
}

const s = StyleSheet.create({
  panel: {
    maxHeight: '52%',
    marginHorizontal: 12,
    marginBottom: 12,
    padding: 14,
    gap: 12,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 20,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  symbol: { color: theme.text, fontSize: 20, fontWeight: '800' },
  price: { color: theme.text, fontSize: 18, fontWeight: '700' },
  change: { fontSize: 13, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 12 },
  good: { color: theme.accent, fontSize: 13, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 },
  stat: { width: '33.33%', gap: 1 },
  label: { color: theme.muted, fontSize: 11 },
  value: { fontSize: 14, fontWeight: '700' },
  ghost: {
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
    alignItems: 'center',
  },
  ghostText: { color: theme.text, fontSize: 14, fontWeight: '600' },
  primary: { flex: 1, backgroundColor: theme.accent, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  primaryText: { color: theme.bg, fontSize: 14, fontWeight: '800' },
  chip: {
    flex: 1,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  input: {
    flex: 1.4,
    fontFamily: font.mono,
    color: theme.text,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
})
