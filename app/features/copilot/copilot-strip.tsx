import React, { useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { theme } from '@/constants/theme'
import type { Timeframe } from '@/features/terrain/risk-types'
import type { Card } from './copilot-types'
import { useCards, useExecuteCard } from './use-copilot'

const THRESHOLD = 110

/**
 * One hedge card at a time. Swipe right to execute (the wallet still asks to sign),
 * swipe left to skip. TWAP cards hand off to `onTwap`.
 */
export function CopilotStrip({ owner, tf, onTwap }: { owner: string; tf: Timeframe; onTwap?: (c: Card) => void }) {
  const cards = useCards(owner, tf)
  const exec = useExecuteCard(owner)
  const [skipped, setSkipped] = useState<string[]>([])
  const [toast, setToast] = useState<{ text: string; tone: 'good' | 'bad' } | null>(null)
  const x = useRef(new Animated.Value(0)).current
  const armed = useRef(0)

  const queue = useMemo(() => (cards.data?.cards ?? []).filter((c) => !skipped.includes(c.id)), [cards.data, skipped])
  const card = queue[0]

  const reset = () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start()
  const fly = (dir: 1 | -1, then: () => void) =>
    Animated.timing(x, { toValue: dir * 500, duration: 180, useNativeDriver: true }).start(() => {
      x.setValue(0)
      then()
    })

  const run = (c: Card) => {
    if (c.mode === 'twap') {
      onTwap?.(c)
      reset()
      return
    }
    setToast(null)
    exec.mutate(c, {
      onSuccess: (r) => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        setToast({
          text: `Sent ${r.signatures.length} swap${r.signatures.length === 1 ? '' : 's'}${r.errors.length ? ` · ${r.errors.length} skipped` : ''}`,
          tone: 'good',
        })
        setSkipped((s) => [...s, c.id])
      },
      onError: (e) => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
        setToast({ text: (e as Error).message, tone: 'bad' })
      },
    })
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
      if (!card || exec.isPending) return reset()
      if (e.translationX > THRESHOLD) {
        if (card.mode === 'twap') return run(card)
        fly(1, () => run(card))
      } else if (e.translationX < -THRESHOLD) fly(-1, () => setSkipped((s) => [...s, card.id]))
      else reset()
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
          {card.mode === 'twap' ? 'Schedule TWAP' : 'Execute'}
        </Animated.Text>
      </View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[s.card, { transform: [{ translateX: x }, { rotate }] }]}>
          <View style={s.row}>
            <Text style={s.headline} numberOfLines={1}>
              {card.headline}
            </Text>
            <Text style={[s.badge, card.mode === 'twap' && { color: theme.warn, borderColor: theme.warn }]}>
              {card.mode === 'twap' ? 'TWAP' : 'Instant'}
            </Text>
          </View>
          <Text style={s.why} numberOfLines={2}>
            {card.why}
          </Text>
          <Text style={s.legs} numberOfLines={1}>
            Sell {sells} → {buys}
          </Text>
          <View style={s.row}>
            <Text style={[s.stat, { color: theme.accent }]}>
              Vol {card.est_vol_reduction_pct >= 0 ? '−' : '+'}
              {Math.abs(card.est_vol_reduction_pct)}%
            </Text>
            <Text style={s.stat}>Impact {card.est_impact_bps} bps</Text>
            <Text style={s.muted}>
              {queue.length > 1 ? `1 of ${queue.length}` : ''} {cards.data?.source === 'rules' ? '· rules' : ''}
            </Text>
          </View>
          {exec.isPending ? (
            <View style={s.overlay}>
              <ActivityIndicator color={theme.accent} />
              <Text style={s.muted}>Re-quoting and building…</Text>
            </View>
          ) : null}
        </Animated.View>
      </GestureDetector>
      {toast ? (
        <Text style={[s.toast, toast.tone === 'bad' && { color: theme.danger }]}>{toast.text}</Text>
      ) : (
        <Text style={s.hint}>Swipe → to act · ← to skip</Text>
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
  underText: { fontSize: 14, fontWeight: '800', letterSpacing: 1 },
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
  legs: { color: theme.text, fontSize: 12 },
  stat: { color: theme.text, fontSize: 12, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 12 },
  hint: { color: theme.muted, fontSize: 11, textAlign: 'center', marginTop: 4 },
  toast: { color: theme.accent, fontSize: 12, textAlign: 'center', marginTop: 4 },
  link: { color: theme.accent, fontSize: 12, fontWeight: '600' },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(20,23,28,0.92)',
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
})
