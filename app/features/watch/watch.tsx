import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, KeyboardAvoidingView, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Text } from '@/components/text'
import { font, theme } from '@/constants/theme'
import { DEMO_WALLET, findAddress } from './address'

const KEY = 'tilt:watched'
type Saved = { address: string; on: boolean }

type Watch = {
  /** the address being viewed read-only, if any */
  watched: string | null
  watch: (address: string) => void
  stop: () => void
  /** opens the sheet to paste an address */
  choose: () => void
}
const Context = createContext<Watch>({ watched: null, watch: () => {}, stop: () => {}, choose: () => {} })
export const useWatch = () => useContext(Context)

/**
 * Viewing any wallet without connecting it. `own` is the connected wallet: connecting one always ends the viewing.
 * The last address is remembered, and so is whether it was still open.
 */
export function WatchProvider({ own, children }: { own?: string; children: React.ReactNode }) {
  const [saved, setSaved] = useState<Saved | null>(null)
  const [choosing, setChoosing] = useState(false)
  const connected = useRef(own)
  connected.current = own
  useEffect(() => {
    if (saved) AsyncStorage.setItem(KEY, JSON.stringify(saved)).catch(() => {})
  }, [saved])

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        const was = raw ? (JSON.parse(raw) as Saved) : null
        const address = was && findAddress(String(was.address))
        // anything chosen while this was loading wins
        if (address) setSaved((now) => now ?? { address, on: was.on === true && !connected.current })
      })
      .catch(() => {})
  }, [])

  // a wallet that has just been connected takes over from the one being viewed
  useEffect(() => {
    if (own) setSaved((now) => now && { ...now, on: false })
  }, [own])

  const watched = saved?.on ? saved.address : null
  const value = useMemo<Watch>(
    () => ({
      watched,
      watch: (address) => (setChoosing(false), setSaved({ address, on: address !== connected.current })),
      stop: () => setSaved((now) => now && { ...now, on: false }),
      choose: () => setChoosing(true),
    }),
    [watched],
  )
  return (
    <Context.Provider value={value}>
      {children}
      {choosing && <WatchSheet own={own} last={saved?.address} onClose={() => setChoosing(false)} />}
    </Context.Provider>
  )
}

function WatchSheet({ own, last, onClose }: { own?: string; last?: string; onClose: () => void }) {
  const { watched, watch, stop } = useWatch()
  const [text, setText] = useState(last ?? '')
  const [bad, setBad] = useState(false)
  const view = () => {
    const address = findAddress(text)
    if (!address) return setBad(true)
    Keyboard.dismiss()
    watch(address)
  }
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable style={s.backdrop} accessibilityLabel="Close" onPress={onClose} />
        <SafeAreaView edges={['bottom']} style={s.sheet}>
          <Text style={s.title}>View any wallet</Text>
          <Text style={s.muted}>
            Paste a Solana address to see its terrain, risk and hedge ideas. It&apos;s read-only: you can simulate
            swaps, not sign them.
          </Text>
          <View style={s.row}>
            <TextInput
              style={[s.input, bad && { borderColor: theme.danger }]}
              value={text}
              onChangeText={(t) => (setText(t), setBad(false))}
              onSubmitEditing={view}
              placeholder="Solana address"
              placeholderTextColor={theme.muted}
              autoCapitalize="none"
              autoCorrect={false}
              selectTextOnFocus
              maxFontSizeMultiplier={1.2}
              accessibilityLabel="Solana address"
            />
            <Pressable
              style={s.paste}
              accessibilityRole="button"
              onPress={() =>
                Clipboard.getString()
                  .then((t) => (setText(t.trim()), setBad(false)))
                  .catch(() => {})
              }
            >
              <Text style={s.link}>Paste</Text>
            </Pressable>
          </View>
          {bad && <Text style={s.danger}>That isn&apos;t a Solana address. Check it and try again.</Text>}
          <Pressable style={s.primary} accessibilityRole="button" onPress={view}>
            <Text style={s.primaryText}>View wallet</Text>
          </Pressable>
          <View style={s.row}>
            <Pressable hitSlop={8} accessibilityRole="button" onPress={() => watch(DEMO_WALLET)}>
              <Text style={s.link}>Try a demo wallet</Text>
            </Pressable>
            {watched && (
              <Pressable hitSlop={8} accessibilityRole="button" onPress={() => (stop(), onClose())}>
                <Text style={s.link}>{own ? 'Back to my wallet' : 'Connect my wallet'}</Text>
              </Pressable>
            )}
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    backgroundColor: theme.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 20,
    gap: 14,
  },
  title: { color: theme.text, fontSize: 20, fontWeight: '800' },
  muted: { color: theme.muted, fontSize: 13, lineHeight: 19 },
  danger: { color: theme.danger, fontSize: 13 },
  paste: { paddingHorizontal: 8, paddingVertical: 12 },
  input: {
    flex: 1,
    fontFamily: font.mono,
    color: theme.text,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 13,
  },
  primary: { backgroundColor: theme.accent, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: theme.bg, fontSize: 15, fontWeight: '800' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 4 },
  link: { color: theme.accent, fontSize: 14, fontWeight: '600' },
})
