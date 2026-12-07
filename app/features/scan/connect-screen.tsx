import React, { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { theme } from '@/constants/theme'

export function ConnectScreen() {
  const { connect } = useMobileWallet()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <View style={s.screen}>
      <Text style={s.brand}>TILT</Text>
      <Text style={s.tag}>Your portfolio as risk terrain.</Text>
      <Pressable
        style={[s.btn, busy && { opacity: 0.6 }]}
        disabled={busy}
        onPress={async () => {
          setBusy(true)
          setError(null)
          try {
            await connect()
          } catch (e) {
            setError((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? <ActivityIndicator color={theme.bg} /> : <Text style={s.btnText}>Connect wallet</Text>}
      </Pressable>
      {error && <Text style={s.error}>{error}</Text>}
      <Text style={s.foot}>Mobile Wallet Adapter · mainnet-beta</Text>
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  brand: { color: theme.text, fontSize: 48, fontWeight: '800', letterSpacing: 12 },
  tag: { color: theme.muted, fontSize: 15, marginBottom: 24 },
  btn: {
    backgroundColor: theme.accent,
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 40,
    minWidth: 220,
    alignItems: 'center',
  },
  btnText: { color: theme.bg, fontSize: 17, fontWeight: '700' },
  error: { color: theme.danger, textAlign: 'center' },
  foot: { color: theme.muted, fontSize: 11, position: 'absolute', bottom: 40 },
})
