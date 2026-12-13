import React, { useMemo, useRef, useState } from 'react'
import { ActivityIndicator, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import { useQuery } from '@tanstack/react-query'
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler'
import { AppConfig } from '@/constants/app-config'
import { theme } from '@/constants/theme'
import type { AssetRisk, MarketAsset, RiskResult, Timeframe } from './risk-types'
import {
  covAccessor,
  elevation,
  layout,
  nodeRadius,
  portfolioVolAnn,
  pulseHz,
  sliderWeights,
  tethers as buildTethers,
} from './math'
import { Label, Orbit, Picker, SceneNode, TerrainScene } from './terrain-scene'
import { ArcSlider, TimeframeControl } from './controls'
import { NodeSheet } from './node-sheet'
import { MarketFilter, MarketStrip, Mode, Tabs } from './market-ui'
import { useMarket } from './use-market'
import { CopilotStrip } from '@/features/copilot/copilot-strip'
import { TwapBanner, TwapConfirm } from '@/features/twap/twap-ui'
import type { Card } from '@/features/copilot/copilot-types'

const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2 })}`
const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)

export function useRisk(owner: string, tf: Timeframe) {
  return useQuery({
    queryKey: ['risk', owner, tf],
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: async (): Promise<RiskResult> => {
      const res = await fetch(`${AppConfig.apiUrl}/wallet/${owner}/risk?tf=${tf}`)
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Risk failed (${res.status})`)
      }
      return res.json()
    },
  })
}

export function TerrainScreen({
  owner,
  onShowList,
  onShowActivity,
  onTwap,
  pushToken = null,
}: {
  owner: string
  onShowList: () => void
  onShowActivity: () => void
  onTwap?: (c: Card) => void
  pushToken?: string | null
}) {
  const [mode, setMode] = useState<Mode>('market')
  const [filter, setFilter] = useState<MarketFilter>('all')
  const [tf, setTf] = useState<Timeframe>('24h')
  const [slider, setSlider] = useState(0.5)
  const [selected, setSelected] = useState<number | null>(null)
  const [twapCard, setTwapCard] = useState<Card | null>(null)
  const [labels, setLabels] = useState<Label[]>([])
  const [size, setSize] = useState({ w: 1, h: 1 })
  const risk = useRisk(owner, tf)
  const market = useMarket(tf, mode === 'market')
  const isMarket = mode === 'market'
  const r = risk.data // the wallet's own portfolio, whichever map is showing
  const query = isMarket ? market : risk
  const map = isMarket ? market.data : risk.data
  const shown = useMemo<(AssetRisk | MarketAsset)[]>(() => {
    if (!isMarket) return risk.data?.assets ?? []
    return (market.data?.assets ?? []).filter((a) => filter === 'all' || a.kind === filter)
  }, [isMarket, filter, risk.data, market.data])
  const held = useMemo(() => new Set(risk.data?.assets.map((a) => a.mint)), [risk.data])

  const orbit = useRef<Orbit>({ theta: 0.6, phi: 0.95, radius: 12 })
  const pickerRef = useRef<Picker | null>(null)

  // layout depends only on correlation structure, not the slider
  const base = useMemo(() => {
    if (!map) return null
    const r = map
    const assets = shown
    const idx = assets.map((a) => r.matrix.ids.indexOf(a.mint))
    const rho = (i: number, j: number) => (idx[i] < 0 || idx[j] < 0 ? null : (r.matrix.rho[idx[i]]?.[idx[j]] ?? null))
    const solIdx = r.matrix.ids.indexOf('SOL')
    return {
      assets,
      pos: layout(
        assets.map((a) => a.mint),
        rho,
      ),
      tethers: buildTethers(assets.length, rho),
      cov: covAccessor(r, assets),
      rhoSol: assets.map((_, i) => (idx[i] < 0 || solIdx < 0 ? null : (r.matrix.rho[idx[i]]?.[solIdx] ?? null))),
      w0: assets.map((a) => a.weight),
      vol: assets.map((a) => a.volAnn),
    }
  }, [map, shown])

  const view = useMemo(() => {
    if (!base || !map) return null
    const r = map
    // the slider rebalances a portfolio; the market map has nothing to rebalance
    const w = isMarket ? base.w0 : sliderWeights(base.w0, base.vol, slider)
    const current = portfolioVolAnn(base.w0, base.cov, r.barSeconds)
    const projected = portfolioVolAnn(w, base.cov, r.barSeconds)
    // many overlapping peaks add up, so the market map is drawn lower
    const scale = isMarket ? 0.6 : current > 0 ? Math.min(1.4, Math.max(0.15, projected / current)) : 1
    const nodes: SceneNode[] = base.assets.map((a, i) => ({
      x: base.pos[i][0],
      z: base.pos[i][1],
      elevation: elevation(a.volAnn),
      radius: nodeRadius(w[i]),
      health: a.liquidity.score,
      pulseHz: pulseHz(a.momentum),
    }))
    const labelIdx = w
      .map((x, i) => [x, i] as const)
      .sort((a, b) => b[0] - a[0])
      .slice(0, isMarket ? 9 : 5)
      .map(([, i]) => i)
    return { nodes, scale, current, projected, labelIdx }
  }, [base, map, slider, isMarket])

  // gestures: one-finger orbit, pinch zoom, tap to pick
  const pan = usePanGesture({
    runOnJS: true,
    maxPointers: 1,
    onUpdate: (e) => {
      const o = orbit.current
      o.theta -= e.changeX * 0.008
      o.phi = Math.min(1.35, Math.max(0.25, o.phi - e.changeY * 0.006))
    },
  })
  const pinch = usePinchGesture({
    runOnJS: true,
    onUpdate: (e) => {
      const o = orbit.current
      o.radius = Math.min(22, Math.max(5, o.radius / (e.scaleChange || 1)))
    },
  })
  const tap = useTapGesture({
    runOnJS: true,
    onActivate: (e) => {
      const hit = pickerRef.current?.((e.x / size.w) * 2 - 1, -(e.y / size.h) * 2 + 1) ?? null
      if (hit != null) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      setSelected(hit)
    },
  })
  const gestures = useExclusiveGestures(useSimultaneousGestures(pan, pinch), tap)

  const sel = selected != null && base ? (base.assets[selected] ?? null) : null
  const heldSel = sel ? r?.assets.find((a) => a.mint === sel.mint) : undefined

  return (
    <View style={s.screen}>
      <View style={s.header}>
        <View>
          <Text style={s.brand}>TILT</Text>
          <Pressable onPress={onShowActivity} hitSlop={8}>
            <Text style={s.navLink}>Activity ›</Text>
          </Pressable>
          {r && <Text style={s.muted}>{usd(r.totals.exitUsd)} exit value</Text>}
        </View>
        {isMarket ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.muted}>US stock market</Text>
            <Text style={[s.status, { color: market.data?.marketClosed ? theme.warn : theme.accent }]}>
              {market.data ? (market.data.marketClosed ? 'Closed' : 'Open') : '—'}
            </Text>
          </View>
        ) : (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.muted}>Projected vol</Text>
            <Text style={[s.vol, view && view.projected > 0.6 && { color: theme.warn }]}>{pct(view?.projected)}</Text>
            {view && Math.abs(view.projected - view.current) > 0.005 && (
              <Text style={s.muted}>now {pct(view.current)}</Text>
            )}
          </View>
        )}
      </View>

      <View style={{ paddingHorizontal: 16, gap: 8 }}>
        <Tabs
          value={mode}
          options={[
            { id: 'market', label: 'Market' },
            { id: 'portfolio', label: 'My portfolio' },
          ]}
          onChange={(m) => (setMode(m), setSelected(null))}
        />
        <TimeframeControl value={tf} onChange={(t) => (setTf(t), setSelected(null))} />
      </View>

      <View
        style={s.canvasWrap}
        onLayout={(e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      >
        {view && base && view.nodes.length > 0 ? (
          <GestureDetector gesture={gestures}>
            <View style={{ flex: 1 }}>
              <TerrainScene
                nodes={view.nodes}
                tethers={base.tethers}
                scale={view.scale}
                selected={selected}
                orbit={orbit}
                pickerRef={pickerRef}
                labelIdx={view.labelIdx}
                onLabels={setLabels}
              />
              {labels.map((l) =>
                l.visible && base.assets[l.i] ? (
                  <Text
                    key={l.i}
                    pointerEvents="none"
                    style={[s.label, { left: l.x - 40, top: l.y - 10 }]}
                    numberOfLines={1}
                  >
                    {base.assets[l.i].symbol}
                  </Text>
                ) : null,
              )}
            </View>
          </GestureDetector>
        ) : (
          <View style={s.center}>
            {query.isLoading ? (
              <>
                <ActivityIndicator color={theme.accent} />
                <Text style={s.muted}>Reading pools, prices and {tf} bars…</Text>
              </>
            ) : query.error ? (
              <>
                <Text style={s.danger}>{(query.error as Error).message}</Text>
                <Pressable style={s.ghost} onPress={() => query.refetch()}>
                  <Text style={s.ghostText}>Retry</Text>
                </Pressable>
              </>
            ) : (
              <Text style={s.muted}>
                {isMarket ? 'Nothing to show here right now.' : 'No priced holdings to map yet.'}
              </Text>
            )}
          </View>
        )}
        {query.isFetching && !query.isLoading && (
          <ActivityIndicator style={s.spinner} color={theme.muted} size="small" />
        )}
        {!isMarket && r && (
          <View style={s.chips} pointerEvents="box-none">
            <Text style={s.chip}>{r.label}</Text>
            {r.portfolio.betaToSol != null && <Text style={s.chip}>β SOL {r.portfolio.betaToSol.toFixed(2)}</Text>}
            <Text style={s.chip}>Eff. N {r.portfolio.effectiveN.toFixed(1)}</Text>
            {r.xstocks.some((x) => x.flagged) && (
              <Text style={[s.chip, { color: theme.warn, borderColor: theme.warn }]}>xStock drift</Text>
            )}
            {r.other.count + r.dust.count > 0 && (
              <Pressable onPress={onShowList}>
                <Text style={s.chip}>+{r.other.count + r.dust.count} other / dust ›</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>

      <TwapBanner owner={owner} onOpen={onShowActivity} />
      {isMarket ? (
        <>
          <View style={{ paddingHorizontal: 16 }}>
            <Tabs
              small
              value={filter}
              options={[
                { id: 'all', label: 'All' },
                { id: 'xstock', label: 'xStocks' },
                { id: 'crypto', label: 'Crypto' },
              ]}
              onChange={(f) => (setFilter(f), setSelected(null))}
            />
          </View>
          <MarketStrip
            assets={shown as MarketAsset[]}
            held={held}
            onSelect={(mint) => setSelected(shown.findIndex((a) => a.mint === mint))}
          />
        </>
      ) : (
        <CopilotStrip owner={owner} tf={tf} onTwap={onTwap ?? setTwapCard} />
      )}
      <TwapConfirm owner={owner} card={twapCard} pushToken={pushToken} onClose={() => setTwapCard(null)} />

      {!isMarket && <ArcSlider value={slider} onChange={setSlider} projectedVolAnn={view?.projected ?? null} />}

      <NodeSheet
        asset={sel}
        held={heldSel}
        referenceUsd={market.data?.referenceUsd}
        drift={sel ? map?.xstocks.find((x) => x.mint === sel.mint) : undefined}
        rhoSol={selected != null && base ? base.rhoSol[selected] : null}
        onClose={() => setSelected(null)}
      />
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg, gap: 10 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  brand: { color: theme.text, fontSize: 22, fontWeight: '800', letterSpacing: 4 },
  vol: { color: theme.text, fontSize: 22, fontWeight: '700' },
  status: { fontSize: 18, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 12 },
  navLink: { color: theme.accent, fontSize: 12, fontWeight: '600', marginTop: 2 },
  danger: { color: theme.danger, textAlign: 'center', paddingHorizontal: 24 },
  canvasWrap: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  spinner: { position: 'absolute', top: 8, right: 16 },
  label: { position: 'absolute', width: 80, textAlign: 'center', color: theme.text, fontSize: 11, fontWeight: '700' },
  chips: { position: 'absolute', left: 12, right: 12, bottom: 6, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    color: theme.muted,
    fontSize: 11,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: 'rgba(11,13,16,0.7)',
  },
  ghost: { borderWidth: 1, borderColor: theme.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  ghostText: { color: theme.text },
})
