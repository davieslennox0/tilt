import React, { MutableRefObject, useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { theme } from '@/constants/theme'
import type { LabelBox } from './math'

export type LabelSink = MutableRefObject<((l: LabelBox[]) => void) | null>

/** Owns the label state, so following the camera doesn't re-render the whole screen. */
export function LabelLayer({ sink }: { sink: LabelSink }) {
  const [labels, setLabels] = useState<LabelBox[]>([])
  useEffect(() => {
    sink.current = setLabels
    return () => {
      sink.current = null
    }
  }, [sink])
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      {labels.map((l) => (
        <Text
          key={l.i}
          numberOfLines={1}
          style={[s.label, l.rho && s.rho, { transform: [{ translateX: l.x - 40 }, { translateY: l.y - 16 }] }]}
        >
          {l.text}
        </Text>
      ))}
    </View>
  )
}

const s = StyleSheet.create({
  rho: { color: theme.accent, fontSize: 12 },
  label: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 80,
    textAlign: 'center',
    color: theme.text,
    fontSize: 11,
    fontWeight: '700',
    textShadowColor: theme.bg,
    textShadowRadius: 4,
  },
})
