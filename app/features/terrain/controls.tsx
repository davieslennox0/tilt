import React, { useEffect, useRef, useState } from 'react'
import { LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import * as Haptics from 'expo-haptics'
import { GestureDetector, usePanGesture, useTapGesture, useExclusiveGestures } from 'react-native-gesture-handler'
import { theme } from '@/constants/theme'
import { TIMEFRAMES, Timeframe } from './risk-types'
import { RISK_THRESHOLD, ZONES, zoneOf } from './math'

export function TimeframeControl({ value, onChange }: { value: Timeframe; onChange: (t: Timeframe) => void }) {
  return (
    <View style={s.seg}>
      {TIMEFRAMES.map((t) => (
        <Pressable
          key={t}
          onPress={() => {
            if (t !== value) Haptics.selectionAsync()
            onChange(t)
          }}
          style={[s.segItem, t === value && s.segActive]}
        >
          <Text style={[s.segText, t === value && s.segTextActive]}>{t}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const ARC_DOTS = 41
const ZONE_COLORS = ['#f87171', '#f5a524', '#eef1f5', '#86efac', '#4ade80']

/**
 * Bottom arc slider, Degen (left) ↔ Defensive (right). Drag anywhere along it.
 * Light haptic per zone, heavy haptic when projected vol crosses RISK_THRESHOLD.
 */
export function ArcSlider({
  value,
  onChange,
  projectedVolAnn,
}: {
  value: number
  onChange: (s: number) => void
  projectedVolAnn: number | null
}) {
  const [w, setW] = useState(0)
  const zone = useRef(zoneOf(value))
  const above = useRef(projectedVolAnn != null && projectedVolAnn > RISK_THRESHOLD)
  const H = 70

  // haptics on zone / risk-threshold crossings (effects, not render: render may run twice)
  const z = zoneOf(value)
  const isAbove = projectedVolAnn != null && projectedVolAnn > RISK_THRESHOLD
  useEffect(() => {
    if (z === zone.current) return
    zone.current = z
    Haptics.selectionAsync()
  }, [z])
  useEffect(() => {
    if (isAbove === above.current) return
    above.current = isAbove
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
  }, [isAbove])

  const set = (x: number) => w > 0 && onChange(Math.min(1, Math.max(0, x / w)))
  const pan = usePanGesture({ runOnJS: true, minDistance: 0, onUpdate: (e) => set(e.x) })
  const tap = useTapGesture({ runOnJS: true, onActivate: (e) => set(e.x) })
  const g = useExclusiveGestures(pan, tap)

  // arc geometry: shallow circle segment spanning the width
  const point = (t: number) => {
    const a = Math.PI * (1 - t) // 180° → 0°
    return { x: (w / 2) * (1 + Math.cos(a) * 0.92), y: H - 14 - Math.sin(a) * (H - 30) }
  }
  const thumb = point(value)

  return (
    <View style={s.arcWrap}>
      <View style={s.arcLabels}>
        <Text style={[s.arcEnd, { color: ZONE_COLORS[0] }]}>Degen</Text>
        <Text style={s.zone}>{ZONES[z]}</Text>
        <Text style={[s.arcEnd, { color: ZONE_COLORS[4] }]}>Defensive</Text>
      </View>
      <GestureDetector gesture={g}>
        <View style={{ height: H }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
          {w > 0 &&
            Array.from({ length: ARC_DOTS }, (_, k) => {
              const t = k / (ARC_DOTS - 1)
              const p = point(t)
              const on =
                Math.abs(t - value) < 0.5 / (ARC_DOTS - 1) + 1e-9 ||
                (value >= 0.5 ? t >= 0.5 && t <= value : t <= 0.5 && t >= value)
              return (
                <View
                  key={k}
                  style={[
                    s.dot,
                    { left: p.x - 2.5, top: p.y - 2.5, backgroundColor: on ? ZONE_COLORS[zoneOf(t)] : theme.line },
                  ]}
                />
              )
            })}
          {w > 0 && <View style={[s.thumb, { left: thumb.x - 13, top: thumb.y - 13, borderColor: ZONE_COLORS[z] }]} />}
        </View>
      </GestureDetector>
    </View>
  )
}

const s = StyleSheet.create({
  seg: {
    flexDirection: 'row',
    backgroundColor: theme.card,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 3,
  },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: 999 },
  segActive: { backgroundColor: theme.accent },
  segText: { color: theme.muted, fontSize: 13, fontWeight: '600' },
  segTextActive: { color: theme.bg },
  arcWrap: { paddingHorizontal: 12, paddingBottom: 6 },
  arcLabels: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  arcEnd: { fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  zone: { color: theme.text, fontSize: 13, fontWeight: '700' },
  dot: { position: 'absolute', width: 5, height: 5, borderRadius: 3 },
  thumb: { position: 'absolute', width: 26, height: 26, borderRadius: 13, backgroundColor: theme.text, borderWidth: 4 },
})
