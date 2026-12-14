import React, { useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Animated, Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import * as Haptics from 'expo-haptics'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { font, theme } from '@/constants/theme'
import type { Timeframe } from '@/features/terrain/risk-types'
import type { Card } from './copilot-types'
import { ConfirmSheet } from './confirm-sheet'
import { SimulateSheet } from './simulate-sheet'
import { useWatch } from '@/features/watch/watch'
import { ExecResult, useCards } from './use-copilot'

const THRESHOLD = 110
/** A quick flick counts even if it's short (points, points per second). */
const FLICK = { distance: 30, velocity: 500 }

/**
 * One hedge card at a time. Tap or swipe right to open the confirm sheet, swipe left to skip.
 * TWAP cards hand off to `onTwap`. Every card can also be simulated, and in a viewed wallet that is all it does.
 */
export function CopilotStrip({
  owner,
  tf,
  mint,
  onTwap,
}: {
  owner: string
  tf: Timeframe
  /** only suggest hedges for this holding */
  mint?: string
  onTwap?: (c: Card) => void
}) {
  const cards = useCards(owner, tf, mint)
  const [confirming, setConfirming] = useState<Card | null>(null)
  const [simulating, setSimulating] = useState<Card | null>(null)
  const readOnly = !!useWatch().watched
  const [skipped, setSkipped] = useState<string[]>([])
  const [toast, setToast] = useState<{ text: string; tone: 'good' | 'bad' } | null>(null)
  const x = useRef(new Animated.Value(0)).current
  const armed = useRef(0)

  const queue = useMemo(() => (cards.data?.cards ?? []).filter((c) => !skipped.includes(c.id)), [cards.data, skipped])
  const card = queue[0]

  const reset = () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start()
  const skip = (then: () => void) =>
    Animated.timing(x, { toValue: -500, duration: 180, useNativeDriver: true }).start(() => {
      x.setValue(0)
      then()
    })

  const act = (c: Card) => {
    setToast(null)
    if (readOnly) setSimulating(c)
    else if (c.mode === 'twap') onTwap?.(c)
    else setConfirming(c)
    reset()
  }
  const sent = (c: Card, r: ExecResult) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    setConfirming(null)
    setToast({
      text: `Sent ${r.signatures.length} swap${r.signatures.length === 1 ? '' : 's'}${r.errors.length ? ` · ${r.errors.length} skipped` : ''}`,
      tone: 'good',
    })
    setSkipped((s) => [...s, c.id])
  }

  const pan = usePanGesture({
    runOnJS: true,
    activeOffsetX: [-12, 12],
    failOffsetY: [-20, 20],
    onUpdate: (e) => {
      x.setValue(e.translationX)
      const zone = e.translationX > THRESHOLD ? 1 : e.translationX < -THRESHOLD ? -1 : 0
      if (zone !== armed.current) {
        armed.current = zone
        if (zone !== 0) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      }
    },
    onDeactivate: (e) => {
      armed.current = 0
      if (!card) return reset()
      const far = Math.abs(e.translationX) > THRESHOLD
      const flick =
        Math.abs(e.translationX) > FLICK.distance &&
        Math.abs(e.velocityX) > FLICK.velocity &&
        e.velocityX * e.translationX > 0
      if (e.canceled || !(far || flick)) reset()
      else if (e.translationX > 0) act(card)
      else skip(() => setSkipped((s) => [...s, card.id]))
    },
  })

  if (cards.isLoading)
    return (
      <View style={[s.wrap, s.center]}>
        <ActivityIndicator color={theme.muted} size="small" />
        <Text style={s.muted}>Copilot is reading your terrain…</Text>
      </View>
    )
  if (cards.error)
    return (
      <Pressable style={[s.wrap, s.center]} onPress={() => cards.refetch()}>
        <Text style={s.muted}>Copilot unavailable · tap to retry</Text>
      </Pressable>
    )
  if (!card)
    return (
      <View style={[s.wrap, s.center]}>
        {toast ? <Text style={[s.toast, toast.tone === 'bad' && { color: theme.danger }]}>{toast.text}</Text> : null}
        <Text style={s.muted}>
          {(cards.data?.cards.length ?? 0) > 0 ? 'All cards handled.' : 'No hedges needed right now.'}
        </Text>
        {skipped.length > 0 && (
          <Pressable onPress={() => setSkipped([])}>
            <Text style={s.link}>Show skipped</Text>
          </Pressable>
        )}
      </View>
    )

  const rotate = x.interpolate({ inputRange: [-300, 0, 300], outputRange: ['-6deg', '0deg', '6deg'] })
  const goOpacity = x.interpolate({ inputRange: [0, THRESHOLD], outputRange: [0, 1], extrapolate: 'clamp' })
  const skipOpacity = x.interpolate({ inputRange: [-THRESHOLD, 0], outputRange: [1, 0], extrapolate: 'clamp' })
  const sells = card.legs.sells.map((l) => `${l.symbol} ${l.pct}%`).join(' · ')
  const buys = card.legs.buys.map((l) => `${l.symbol} ${Math.round(l.weight * 100)}%`).join(' · ')

  return (
    <View style={s.wrap}>
      <View style={s.under}>
        <Animated.Text style={[s.underText, { color: theme.danger, opacity: skipOpacity }]}>Skip</Animated.Text>
        <Animated.Text style={[s.underText, { color: theme.accent, opacity: goOpacity }]}>
          {readOnly ? 'Simulate' : card.mode === 'twap' ? 'Schedule TWAP' : 'Review swap'}
        </Animated.Text>
      </View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[s.card, { transform: [{ translateX: x }, { rotate }] }]}>
          <Pressable
            style={{ gap: 6 }}
            accessibilityRole="button"
            accessibilityHint="Opens the details to review before anything is traded"
            onPress={() => act(card)}
          >
            <View style={s.row}>
              <Text style={s.headline} numberOfLines={2}>
                {card.headline}
              </Text>
              <Text style={[s.badge, card.mode === 'twap' && { color: theme.warn, borderColor: theme.warn }]}>
                {card.mode === 'twap' ? 'TWAP' : 'Instant'}
              </Text>
            </View>
            <Text style={s.why} numberOfLines={3}>
              {card.why}
            </Text>
            <View style={s.row}>
              <Text style={s.legs} numberOfLines={2}>
                Sell {sells} → {buys}
              </Text>
              <Pressable
                style={[s.simulate, readOnly && { backgroundColor: theme.accent }]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityHint="Test-runs the real transaction. Nothing is signed or sent"
                onPress={() => (setToast(null), setSimulating(card))}
              >
                <Text style={[s.simulateText, readOnly && { color: theme.bg }]}>Simulate</Text>
              </Pressable>
            </View>
            <View style={s.row}>
              <Text style={[s.stat, { color: card.est_vol_reduction_pct >= 0 ? theme.accent : theme.warn }]}>
                Vol {card.est_vol_reduction_pct >= 0 ? '−' : '+'}
                {Math.abs(card.est_vol_reduction_pct)}%
              </Text>
              <Text style={s.stat}>Impact {card.est_impact_bps} bps</Text>
              <Text style={s.muted}>
                {queue.length > 1 ? `1 of ${queue.length}` : ''} {cards.data?.source === 'rules' ? '· rules' : ''}
              </Text>
            </View>
          </Pressable>
        </Animated.View>
      </GestureDetector>
      {toast ? (
        <Text style={[s.toast, toast.tone === 'bad' && { color: theme.danger }]}>{toast.text}</Text>
      ) : (
        <Text style={s.hint}>Tap or swipe → to {readOnly ? 'simulate' : 'review'} · ← to skip</Text>
      )}
      {simulating && (
        <SimulateSheet key={simulating.id} owner={owner} card={simulating} onClose={() => setSimulating(null)} />
      )}
      {confirming && (
        <ConfirmSheet
          key={confirming.id}
          owner={owner}
          card={confirming}
          onTwap={onTwap && ((c) => (setConfirming(null), onTwap(c)))}
          onSent={(r) => sent(confirming, r)}
          onClose={() => setConfirming(null)}
        />
      )}
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { marginHorizontal: 12, minHeight: 150, justifyContent: 'center' },
  center: { alignItems: 'center', gap: 6 },
  under: {
    ...StyleSheet.absoluteFill,
    bottom: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  underText: { fontFamily: font.ui, fontSize: 14, fontWeight: '800', letterSpacing: 1 },
  card: { backgroundColor: theme.card, borderRadius: 16, borderWidth: 1, borderColor: theme.line, padding: 14, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headline: { color: theme.text, fontSize: 15, fontWeight: '700', flex: 1 },
  badge: {
    color: theme.accent,
    borderColor: theme.accent,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    fontSize: 11,
    fontWeight: '700',
  },
  why: { color: theme.muted, fontSize: 12, lineHeight: 16 },
  legs: { color: theme.text, fontSize: 12, flex: 1 },
  simulate: { borderWidth: 1, borderColor: theme.accent, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 },
  simulateText: { color: theme.accent, fontSize: 12, fontWeight: '800' },
  stat: { color: theme.text, fontSize: 12, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 12 },
  hint: { color: theme.muted, fontSize: 11, textAlign: 'center', marginTop: 4 },
  toast: { color: theme.accent, fontSize: 12, textAlign: 'center', marginTop: 4 },
  link: { color: theme.accent, fontSize: 12, fontWeight: '600' },
})
