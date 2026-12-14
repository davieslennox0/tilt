import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { reportCrash } from '@/crash-guard'
import { theme } from '@/constants/theme'

type Props = { children: React.ReactNode; onFallback: () => void; fallbackLabel: string }

/** If 3D can't start on this device, the rest of Tilt still works from the holdings list. */
export class TerrainBoundary extends React.Component<Props, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    reportCrash(error, 'terrain', info.componentStack)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <View style={s.wrap}>
        <Text style={s.title}>The 3D terrain couldn&apos;t load</Text>
        <Text style={s.body}>We&apos;ve been told about it. The rest of Tilt still works.</Text>
        <Pressable style={s.btn} onPress={this.props.onFallback}>
          <Text style={s.btnText}>{this.props.fallbackLabel}</Text>
        </Pressable>
      </View>
    )
  }
}

const s = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  title: { color: theme.text, fontSize: 18, fontWeight: '800' },
  body: { color: theme.muted, fontSize: 12, textAlign: 'center' },
  btn: { backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 12 },
  btnText: { color: theme.bg, fontWeight: '800' },
})
