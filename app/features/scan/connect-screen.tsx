import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { theme } from '@/constants/theme'
import { ConnectButton } from './connect-button'

export function ConnectScreen({ onExplore }: { onExplore: () => void }) {
  return (
    <View style={s.screen}>
      <Text style={s.brand}>TILT</Text>
      <Text style={s.tag}>Your portfolio as risk terrain.</Text>
      <ConnectButton />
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
  link: { color: theme.accent, fontSize: 14, fontWeight: '600' },
  foot: { color: theme.muted, fontSize: 11, position: 'absolute', bottom: 40 },
})
