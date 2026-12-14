import React, { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { useWallet } from '@/features/wallet/use-wallet'
import { theme } from '@/constants/theme'

export function ConnectButton() {
  const { connect } = useWallet()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const onPress = async () => {
    setBusy(true)
    setError(null)
    try {
      await connect()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={s.wrap}>
      <Pressable style={[s.btn, busy && { opacity: 0.6 }]} disabled={busy} onPress={onPress}>
        {busy ? <ActivityIndicator color={theme.bg} /> : <Text style={s.btnText}>Connect wallet</Text>}
      </Pressable>
      {busy && (
        <Text style={s.hint}>
          Approve Tilt in your wallet. If nothing happens after you approve, wait: Tilt asks again by itself.
        </Text>
      )}
      {error && <Text style={s.error}>{error}</Text>}
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 16 },
  btn: {
    backgroundColor: theme.accent,
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 40,
    minWidth: 220,
    alignItems: 'center',
  },
  btnText: { color: theme.bg, fontSize: 17, fontWeight: '700' },
  hint: { color: theme.muted, fontSize: 13, textAlign: 'center' },
  error: { color: theme.danger, textAlign: 'center' },
})
