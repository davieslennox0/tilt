import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { theme } from '@/constants/theme'
import { DEMO_WALLET } from '@/features/watch/address'
import { useWatch } from '@/features/watch/watch'
import { ConnectButton } from './connect-button'

export function ConnectScreen({ onExplore }: { onExplore: () => void }) {
  const { watch, choose } = useWatch()
  return (
    <View style={s.screen}>
      <Text style={s.brand}>TILT</Text>
      <Text style={s.tag}>Your portfolio as risk terrain.</Text>
      <ConnectButton />
      <View style={s.pair}>
        <Pressable style={s.ghost} accessibilityRole="button" onPress={choose}>
          <Text style={s.ghostText}>View any wallet</Text>
        </Pressable>
        <Pressable style={s.ghost} accessibilityRole="button" onPress={() => watch(DEMO_WALLET)}>
          <Text style={s.ghostText}>Try a demo wallet</Text>
        </Pressable>
      </View>
      <Pressable onPress={onExplore} hitSlop={12}>
        <Text style={s.link}>Explore the market first ›</Text>
      </Pressable>
      <Text style={s.foot}>Mobile Wallet Adapter · mainnet-beta</Text>
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  brand: { color: theme.text, fontSize: 48, fontWeight: '800', letterSpacing: 12 },
  tag: { color: theme.muted, fontSize: 15, marginBottom: 24 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10 },
  ghost: { borderWidth: 1, borderColor: theme.line, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  ghostText: { color: theme.text, fontSize: 14, fontWeight: '600' },
  link: { color: theme.accent, fontSize: 14, fontWeight: '600' },
  foot: { color: theme.muted, fontSize: 11, position: 'absolute', bottom: 40 },
})
