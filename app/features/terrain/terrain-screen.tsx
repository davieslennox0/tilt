import { api } from '@/features/net/api'
import { explain } from '@/features/net/errors'
import { staleNote } from '@/features/net/stale'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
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
import { theme } from '@/constants/theme'
import { ConnectButton } from '@/features/scan/connect-button'
import type { AssetRisk, MarketAsset, RiskResult, Timeframe } from './risk-types'
import {
  axisShape,
  candleChange,
  candleColor,
  candleScale,
  candleShape,
  covAccessor,
  driftRing,
  elevation,
  LabelBox,
  layout,
  liveBars,
  liveCandle,
  portfolioVolAnn,
  priceAxis,
  ROW_BARS,
  rowPlace,
  sliderWeights,
  tethers as buildTethers,
  tetherMin,
  topMovers,
  widthFromLiquidity,
  widthFromWeight,
} from './math'
import { Focus, Orbit, Peak, Picker, RowCandle, SceneNode, TerrainScene } from './terrain-scene'
import { MapControls, MAX_RADIUS, MIN_RADIUS } from './map-controls'
import { LabelLayer } from './label-layer'
import { ArcSlider, TimeframeControl } from './controls'
import { FocusPanel } from './focus-panel'
import { useHistory } from './use-focus'
import { MarketFilter, MarketStrip, Mode, signedPct, Tabs } from './market-ui'
import { useMarket } from './use-market'
import { untilRollover, useLivePrices } from './use-live-prices'
import { usePicks } from './use-picks'
import { AssetSearch, ListedAsset } from './asset-search'
import { Guide } from '@/features/guide/guide'
import { useGuide } from '@/features/guide/use-guide'
import { CopilotStrip } from '@/features/copilot/copilot-strip'
import { TwapBanner, TwapConfirm } from '@/features/twap/twap-ui'
import type { Card } from '@/features/copilot/copilot-types'
import { useWatch } from '@/features/watch/watch'
import { ellipsify } from '@/utils/ellipsify'

const REVEAL_MS = 5_000
const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2 })}`
const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)

export function useRisk(owner: string | undefined, tf: Timeframe) {
  return useQuery({
    queryKey: ['risk', owner, tf],
    enabled: !!owner,
    staleTime: 15_000,
    refetchInterval: (q) => untilRollover(q.state.data?.assets),
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
    queryFn: () => api<RiskResult>(`/wallet/${owner}/risk?tf=${tf}`),
  })
}

export function TerrainScreen({
  owner,
  onShowList,
  onShowActivity,
  onTwap,
  pushToken = null,
}: {
  /** absent while exploring the market without a wallet */
  owner?: string
  onShowList: () => void
  onShowActivity: () => void
  onTwap?: (c: Card) => void
  pushToken?: string | null
}) {
  const { watched, choose } = useWatch()
  const [mode, setMode] = useState<Mode>(watched ? 'portfolio' : 'market')
  const [filter, setFilter] = useState<MarketFilter>('all')
  /** amber rings sized by each xStock's gap to the CoinGecko price */
  const [showDrift, setShowDrift] = useState(false)
  const [tf, setTf] = useState<Timeframe>('24h')
  const [slider, setSlider] = useState(0.5)
  /** One asset fills the view once it is on the map; until then it is still being added. */
  const [focus, setFocus] = useState<{ mint: string; symbol: string } | null>(null)
  const [motion, setMotion] = useState(false)
  const [searching, setSearching] = useState(false)
  const [revealAt, setRevealAt] = useState(0)
  const [twapCard, setTwapCard] = useState<Card | null>(null)
  const [size, setSize] = useState({ w: 1, h: 1 })
  const { picks, add, remove } = usePicks()
  const guide = useGuide()
  const isMarket = mode === 'market'
  const risk = useRisk(owner, tf)
  const market = useMarket(tf, isMarket, picks)
  const r = owner ? risk.data : undefined // the wallet's own portfolio, whichever map is showing
  const query = isMarket ? market : risk
  const map = isMarket ? market.data : r
  const shown = useMemo<(AssetRisk | MarketAsset)[]>(() => {
    if (!isMarket) return r?.assets ?? []
    return (market.data?.assets ?? []).filter((a) => filter === 'all' || a.kind === filter)
  }, [isMarket, filter, r, market.data])
  /** the wallet's stock furthest from CoinGecko's price, when that gap is worth knowing about */
  const drifted = r?.xstocks.filter((x) => x.flagged).sort((p, q) => Math.abs(q.drift ?? 0) - Math.abs(p.drift ?? 0))[0]
  const old = staleNote(!!map?.stale || query.isRefetchError, map?.computedAt)
  const held = useMemo(() => new Set(r?.assets.map((a) => a.mint)), [r])
  const onMap = useMemo(() => new Set(market.data?.assets.map((a) => a.mint)), [market.data])

  const prices = useLivePrices(useMemo(() => shown.map((a) => a.mint), [shown]))
  const live = useMemo(
    () =>
      shown.map((a) => {
        const candle = liveCandle(a.candle, prices[a.mint])
        return 'kind' in a
          ? { ...a, candle, priceUsd: prices[a.mint] ?? a.priceUsd, change: candleChange(candle) }
          : { ...a, candle }
      }),
    [shown, prices],
  )

  const orbit = useRef<Orbit>({ theta: 0.6, phi: 0.9, radius: 12, touchedAt: 0 })
  const pickerRef = useRef<Picker | null>(null)
  const labelSink = useRef<((l: LabelBox[]) => void) | null>(null)

  // a wallet picked for viewing opens on its own terrain
  useEffect(() => {
    if (!watched) return
    setMode('portfolio')
    setFocus(null)
    setSlider(0.5)
  }, [watched])

  useEffect(() => {
    if (!revealAt) return
    const t = setTimeout(() => setRevealAt(0), REVEAL_MS)
    return () => clearTimeout(t)
  }, [revealAt])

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
      tethers: buildTethers(assets.length, rho, tetherMin(r.tf)),
      cov: covAccessor(r, assets),
      rhoSol: assets.map((_, i) => (idx[i] < 0 || solIdx < 0 ? null : (r.matrix.rho[idx[i]]?.[solIdx] ?? null))),
      w0: assets.map((a) => a.weight),
      vol: assets.map((a) => a.volAnn),
    }
  }, [map, shown])

  // terrain: volatility as height, weight or depth as width. Live prices don't touch it.
  const view = useMemo(() => {
    if (!base || !map) return null
    // the slider rebalances a portfolio; the market map has nothing to rebalance
    const w = isMarket ? base.w0 : sliderWeights(base.w0, base.vol, slider)
    const current = portfolioVolAnn(base.w0, base.cov, map.barSeconds)
    const projected = portfolioVolAnn(w, base.cov, map.barSeconds)
    // many overlapping peaks add up, so the market map is drawn lower
    const scale = isMarket ? 0.55 : current > 0 ? Math.min(1.4, Math.max(0.15, projected / current)) : 1
    const peaks: Peak[] = base.assets.map((a, i) => ({
      x: base.pos[i][0],
      z: base.pos[i][1],
      elevation: elevation(a.volAnn),
      width: isMarket ? widthFromLiquidity(a.liquidity.reserveUsd) : widthFromWeight(w[i]),
    }))
    return { peaks, scale, current, projected }
  }, [base, map, slider, isMarket])

  const focusIdx = focus ? live.findIndex((a) => a.mint === focus.mint) : -1
  const focused = focusIdx < 0 ? undefined : live[focusIdx]
  const bars = useHistory(focused?.mint, tf)
  const axis = useMemo(() => priceAxis([...bars, focused?.candle]), [bars, focused?.candle])

  const nodes = useMemo<SceneNode[]>(() => {
    if (!view || view.peaks.length !== live.length) return []
    const stocks = new Set(map?.xstocks.map((x) => x.mint))
    const scale = candleScale(live.map((a) => a.candle))
    const movers = topMovers(live.map((a) => candleChange(a.candle)))
    const drift = new Map(map?.xstocks.map((x) => [x.mint, x.drift]))
    return live.map((a, i) => ({
      id: a.mint,
      label: a.symbol,
      close: a.candle?.c ?? 0,
      // in focus the candle shares its price axis with the history behind it
      shape: i === focusIdx && axis && a.candle ? axisShape(a.candle, axis) : candleShape(a.candle, scale),
      width: view.peaks[i].width,
      color: candleColor(candleChange(a.candle)),
      offHours: !!map?.marketClosed && (stocks.has(a.mint) || ('kind' in a && a.kind === 'xstock')),
      beam: movers.includes(i),
      ring: isMarket && showDrift && drift.get(a.mint) != null ? driftRing(drift.get(a.mint)!) : null,
    }))
  }, [view, live, map, focusIdx, axis, isMarket, showDrift])

  const sceneFocus = useMemo<Focus | null>(() => {
    if (!view || !base || !nodes[focusIdx]) return null
    const linked = base.tethers.flatMap((t) => (t.i === focusIdx ? [t.j] : t.j === focusIdx ? [t.i] : []))
    const row: RowCandle[] = axis
      ? liveBars(bars, nodes[focusIdx].close).map((b) => ({
          shape: axisShape(b, axis, 0.02),
          color: candleColor(b.c === b.o ? null : Math.sign(b.c - b.o)),
        }))
      : []
    return {
      id: nodes[focusIdx].id,
      index: focusIdx,
      linked: new Set(linked),
      place: rowPlace(view.peaks[focusIdx], ROW_BARS[tf]),
      row,
    }
  }, [view, base, nodes, focusIdx, axis, bars, tf])

  const exit = () => setFocus(null)
  useEffect(() => {
    if (!focus) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (setFocus(null), true))
    return () => sub.remove()
  }, [focus])
  const open = (i: number) => setFocus({ mint: shown[i].mint, symbol: shown[i].symbol })
  const viewAsset = (a: ListedAsset) => {
    setSearching(false)
    setMode('market')
    setFilter('all')
    setShowDrift(false)
    if (!onMap.has(a.mint)) add(a.mint)
    setFocus({ mint: a.mint, symbol: a.symbol })
  }
  // a new view refits the camera; refreshed prices don't
  const fitKey = useMemo(() => [mode, map?.tf, ...shown.map((a) => a.mint).sort()].join('|'), [mode, map?.tf, shown])

  // gestures: one-finger orbit, pinch zoom, tap to pick
  const pan = usePanGesture({
    runOnJS: true,
    maxPointers: 1,
    onUpdate: (e) => {
      const o = orbit.current
      o.touchedAt = Date.now()
      o.theta -= e.changeX * 0.008
      o.phi = Math.min(1.35, Math.max(0.25, o.phi - e.changeY * 0.006))
    },
  })
  const pinch = usePinchGesture({
    runOnJS: true,
    onUpdate: (e) => {
      const o = orbit.current
      o.touchedAt = Date.now()
      o.radius = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, o.radius / (e.scaleChange || 1)))
    },
  })
  const tap = useTapGesture({
    runOnJS: true,
    onActivate: (e) => {
      const hit = pickerRef.current?.((e.x / size.w) * 2 - 1, -(e.y / size.h) * 2 + 1) ?? null
      if (hit != null) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      orbit.current.touchedAt = Date.now()
      setRevealAt(Date.now())
      if (hit != null && shown[hit]) open(hit)
    },
  })
  const gestures = useExclusiveGestures(useSimultaneousGestures(pan, pinch), tap)

  return (
    <View style={s.screen}>
      <View style={s.header}>
        <View style={{ flexShrink: 1 }}>
          <Text style={s.brand}>TILT</Text>
          {isMarket ? (
            <Text style={s.muted}>Market{market.data ? ` · ${shown.length} assets` : ''}</Text>
          ) : owner ? (
            r && <Text style={s.muted}>{usd(r.totals.exitUsd)} exit value</Text>
          ) : (
            <Text style={s.muted}>Connect wallet</Text>
          )}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {owner && !watched && (
              <Pressable onPress={onShowActivity} hitSlop={8}>
                <Text style={s.navLink}>Activity ›</Text>
              </Pressable>
            )}
            {owner && (
              <Pressable onPress={onShowList} hitSlop={8}>
                <Text style={s.navLink}>Wallet ›</Text>
              </Pressable>
            )}
            <Pressable onPress={guide.show} hitSlop={8}>
              <Text style={s.navLink}>Guide ›</Text>
            </Pressable>
          </View>
        </View>
        {isMarket ? (
          <Pressable
            style={[s.pill, { borderColor: market.data?.marketClosed ? theme.warn : theme.accent }]}
            accessibilityRole="button"
            accessibilityHint="Shows only stocks, with a ring for how far each trades from its reference price"
            hitSlop={8}
            disabled={!market.data}
            onPress={() => (setFocus(null), setFilter('xstock'), setShowDrift(true), Haptics.selectionAsync())}
          >
            <Text style={[s.pillText, { color: market.data?.marketClosed ? theme.warn : theme.accent }]}>
              {market.data ? `US market ${market.data.marketClosed ? 'Closed' : 'Open'} ›` : 'US market —'}
            </Text>
          </Pressable>
        ) : !owner ? null : (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.muted}>Projected vol</Text>
            <Text style={[s.vol, view && view.projected > 0.6 && { color: theme.warn }]}>
              {pct(live.length ? view?.projected : null)}
            </Text>
            {view && Math.abs(view.projected - view.current) > 0.005 && (
              <Text style={s.muted}>now {pct(view.current)}</Text>
            )}
          </View>
        )}
      </View>

      <View style={{ paddingHorizontal: 16, gap: 8 }}>
        {!focused && (
          <Tabs
            value={mode}
            options={[
              { id: 'market', label: 'Market' },
              { id: 'portfolio', label: 'My portfolio' },
            ]}
            onChange={(m) => (setMode(m), setFocus(null))}
          />
        )}
        <TimeframeControl value={tf} onChange={setTf} />
      </View>

      <View
        style={s.canvasWrap}
        onLayout={(e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      >
        {view && base && nodes.length > 0 ? (
          <GestureDetector gesture={gestures}>
            <View style={{ flex: 1 }}>
              {/* the canvas has its own touch responder, which would cancel the drag, pinch and tap above */}
              <View style={{ flex: 1 }} pointerEvents="none">
                <TerrainScene
                  nodes={nodes}
                  peaks={view.peaks}
                  tethers={base.tethers}
                  scale={view.scale}
                  focus={sceneFocus}
                  orbit={orbit}
                  pickerRef={pickerRef}
                  fitKey={fitKey}
                  still={!!focused || searching}
                  revealAll={revealAt > 0}
                  labels={labelSink}
                />
              </View>
              <LabelLayer sink={labelSink} />
            </View>
          </GestureDetector>
        ) : (
          <View style={s.center}>
            {!isMarket && !owner ? (
              <>
                <Text style={s.muted}>Connect a wallet to see your own holdings as terrain.</Text>
                <ConnectButton />
                <Pressable hitSlop={12} accessibilityRole="button" onPress={choose}>
                  <Text style={s.navLink}>View any wallet ›</Text>
                </Pressable>
              </>
            ) : query.isLoading ? (
              <>
                <ActivityIndicator color={theme.accent} />
                <Text style={s.muted}>Reading pools, prices and {tf} bars…</Text>
              </>
            ) : query.error ? (
              <>
                <Text style={s.danger}>{explain((query.error as Error).message)}</Text>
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
        {view && base && nodes.length > 0 && <MapControls orbit={orbit} motion={motion} onMotion={setMotion} />}
        {query.isFetching && !query.isLoading && (
          <ActivityIndicator style={s.spinner} color={theme.muted} size="small" />
        )}
        {!isMarket && owner && !focused && (
          <View style={s.viewing} pointerEvents="box-none">
            <Pressable hitSlop={8} accessibilityRole="button" onPress={choose}>
              <Text style={[s.chip, { color: theme.accent, borderColor: theme.accent }]}>
                {watched ? `Viewing ${ellipsify(watched, 4)} · Change ›` : 'View any wallet ›'}
              </Text>
            </Pressable>
            {drifted && (
              <Text style={[s.chip, { color: theme.warn, borderColor: theme.warn }]}>
                {drifted.symbol} drift {signedPct(drifted.drift)}
              </Text>
            )}
          </View>
        )}
        {nodes.length > 0 && (
          <View style={[s.notices, !isMarket && !focused && { top: 36 }]} pointerEvents="none">
            {old && <Text style={[s.chip, { color: theme.warn, borderColor: theme.warn }]}>{old}</Text>}
            {map?.tf === '5m' && base?.tethers.length === 0 && (
              <Text style={s.chip}>Correlations need ≥1h of data</Text>
            )}
            {isMarket && showDrift && !focused && (
              <Text style={[s.chip, { color: theme.warn, borderColor: theme.warn }]}>
                Ring size = gap to CoinGecko price
              </Text>
            )}
            {isMarket && focus && !focused && (
              <Text style={s.chip}>
                {market.isFetching
                  ? `Adding ${focus.symbol} to the terrain…`
                  : `${focus.symbol} couldn't be charted right now`}
              </Text>
            )}
          </View>
        )}
        {!isMarket && r && !focused && (
          <View style={s.chips} pointerEvents="box-none">
            <Text style={s.chip}>{r.label}</Text>
            {r.portfolio.betaToSol != null && <Text style={s.chip}>β SOL {r.portfolio.betaToSol.toFixed(2)}</Text>}
            {live.length > 0 && <Text style={s.chip}>Eff. N {r.portfolio.effectiveN.toFixed(1)}</Text>}
            {r.other.count + r.dust.count > 0 && (
              <Pressable onPress={onShowList}>
                <Text style={s.chip}>+{r.other.count + r.dust.count} other / dust ›</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>

      {focused ? (
        <FocusPanel
          key={focused.mint}
          owner={owner}
          asset={focused}
          tf={map?.tf ?? tf}
          held={r?.assets.find((a) => a.mint === focused.mint)}
          drift={map?.xstocks.find((x) => x.mint === focused.mint)}
          marketClosed={!!map?.marketClosed}
          rhoSol={base?.rhoSol[focusIdx] ?? null}
          onTwap={onTwap ?? setTwapCard}
          onBack={exit}
        />
      ) : (
        <>
          {owner && !watched && <TwapBanner owner={owner} onOpen={onShowActivity} />}
          {isMarket ? (
            <>
              <View style={s.filterRow}>
                <View style={{ flex: 1 }}>
                  <Tabs
                    small
                    value={filter}
                    options={[
                      { id: 'all', label: 'All' },
                      { id: 'xstock', label: 'xStocks' },
                      { id: 'crypto', label: 'Crypto' },
                    ]}
                    onChange={(f) => (setFilter(f), setShowDrift(false), setFocus(null))}
                  />
                </View>
                <Pressable style={s.search} accessibilityRole="button" onPress={() => setSearching(true)}>
                  <Text style={s.searchText}>Search</Text>
                </Pressable>
              </View>
              <MarketStrip
                assets={live as MarketAsset[]}
                held={held}
                drift={market.data?.xstocks}
                driftOnly={showDrift}
                onSelect={(mint) => open(shown.findIndex((a) => a.mint === mint))}
              />
            </>
          ) : owner ? (
            <>
              <ArcSlider value={slider} onChange={setSlider} projectedVolAnn={view?.projected ?? null} />
              <CopilotStrip owner={owner} tf={tf} onTwap={onTwap ?? setTwapCard} />
            </>
          ) : null}
        </>
      )}
      {owner && <TwapConfirm owner={owner} card={twapCard} pushToken={pushToken} onClose={() => setTwapCard(null)} />}

      {guide.open && <Guide onClose={guide.close} />}
      <AssetSearch
        visible={searching}
        onMap={onMap}
        picks={picks}
        onView={viewAsset}
        onRemove={remove}
        onClose={() => setSearching(false)}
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
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { fontSize: 12, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 12 },
  navLink: { color: theme.accent, fontSize: 12, fontWeight: '600', marginTop: 2 },
  danger: { color: theme.danger, textAlign: 'center', paddingHorizontal: 24 },
  canvasWrap: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  spinner: { position: 'absolute', top: 8, right: 16 },
  notices: { position: 'absolute', top: 6, left: 0, right: 0, alignItems: 'center', gap: 6 },
  viewing: { position: 'absolute', top: 6, left: 12, right: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  search: { backgroundColor: theme.accent, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 8 },
  searchText: { color: theme.bg, fontSize: 13, fontWeight: '800' },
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
