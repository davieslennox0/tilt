import React, { MutableRefObject, useEffect, useRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import { SensorType, useAnimatedReaction, useAnimatedSensor } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Text } from '@/components/text'
import { theme } from '@/constants/theme'
import { tiltOffset } from './math'
import type { Orbit } from './terrain-scene'

export const MIN_RADIUS = 2.5
export const MAX_RADIUS = 26
const STEP = 1.25

/** Everything two fingers can do, for one thumb: zoom buttons, and a switch to turn the map by tilting the phone. */
export function MapControls({
  orbit,
  motion,
  onMotion,
}: {
  orbit: MutableRefObject<Orbit>
  motion: boolean
  onMotion: (on: boolean) => void
}) {
  const zoom = (by: number) => {
    const o = orbit.current
    o.touchedAt = Date.now()
    o.radius = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, o.radius * by))
    Haptics.selectionAsync()
  }
  return (
    <View style={s.wrap} pointerEvents="box-none">
      <Pressable style={s.btn} accessibilityRole="button" accessibilityLabel="Zoom in" onPress={() => zoom(1 / STEP)}>
        <Text style={s.sign}>+</Text>
      </Pressable>
      <Pressable style={s.btn} accessibilityRole="button" accessibilityLabel="Zoom out" onPress={() => zoom(STEP)}>
        <Text style={s.sign}>−</Text>
      </Pressable>
      <Pressable
        style={[s.btn, motion && s.on]}
        accessibilityRole="switch"
        accessibilityState={{ checked: motion }}
        accessibilityLabel="Tilt the phone to move the map"
        onPress={() => (Haptics.selectionAsync(), onMotion(!motion))}
      >
        <Text style={[s.word, motion && { color: theme.bg }]}>Tilt</Text>
      </Pressable>
      {motion && <PhoneTilt orbit={orbit} />}
    </View>
  )
}

/** Mounted only while switched on, so the sensor is off otherwise. */
function PhoneTilt({ orbit }: { orbit: MutableRefObject<Orbit> }) {
  const gravity = useAnimatedSensor(SensorType.GRAVITY, { interval: 33 })
  const rest = useRef<{ side: number; fwd: number } | null>(null)
  const move = (x: number, y: number, z: number) => {
    if (x === 0 && y === 0 && z === 0) return // no reading yet
    const now = { side: Math.atan2(x, Math.hypot(y, z)), fwd: Math.atan2(z, Math.hypot(x, y)) }
    const r = (rest.current ??= now)
    // however the phone is held slowly becomes the new level, so it never has to be held at an angle
    r.side += (now.side - r.side) * 0.004
    r.fwd += (now.fwd - r.fwd) * 0.004
    orbit.current.tilt = tiltOffset(now.side - r.side, now.fwd - r.fwd)
  }
  useAnimatedReaction(
    () => gravity.sensor.value,
    (v) => {
      scheduleOnRN(move, v.x, v.y, v.z)
    },
  )
  useEffect(() => {
    const o = orbit.current
    return () => {
      o.tilt = undefined
    }
  }, [orbit])
  return null
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', right: 12, top: 0, bottom: 0, justifyContent: 'center', gap: 8 },
  btn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(20,23,28,0.8)',
    borderWidth: 1,
    borderColor: theme.line,
  },
  on: { backgroundColor: theme.accent, borderColor: theme.accent },
  sign: { color: theme.text, fontSize: 20, fontWeight: '600' },
  word: { color: theme.text, fontSize: 12, fontWeight: '700' },
})
