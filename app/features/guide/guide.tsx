import React, { useState } from 'react'
import { Modal, Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { theme } from '@/constants/theme'
import { DOWN, UP } from '@/features/terrain/math'

const STEPS: { title: string; body: string; art?: React.ReactNode }[] = [
  {
    title: 'The market as a landscape',
    body: 'Each candle is one asset. The ground rises under assets whose price swings the most, so high hills mean higher risk.',
  },
  {
    title: 'Reading a candle',
    body: 'Green is up and red is down over the time range you pick. The thick part runs from the opening price to the live price, and the thin line shows the high and low. A white cap marks a move too big to draw to scale. The three biggest movers have a beam of light. An amber dot means the US stock market is closed.',
    art: (
      <View style={{ flexDirection: 'row', gap: 28 }}>
        <MiniCandle color={UP} wick={62} body={34} lift={14} />
        <MiniCandle color={DOWN} wick={52} body={24} lift={18} />
      </View>
    ),
  },
  {
    title: 'Lines between candles',
    body: 'A line joins assets that tend to move together. Holding several joined assets spreads your risk less than it seems.',
  },
  {
    title: 'Look around',
    body: 'Drag to turn the map. Zoom with + and −, or pinch. Switch on Tilt to move the map by tilting your phone. Tap a candle to focus on it: you see its recent price history, what it moves with, and how much you can sell without moving the price.',
  },
  {
    title: 'Find any asset',
    body: 'Tap Search to browse Solana tokens and stocks, or type a name. Choose one to put it on the map. Tap “US market” to see how far each stock trades from its reference price.',
  },
  {
    title: 'Your portfolio',
    body: 'Connect a wallet to see your own holdings this way, with suggestions for lowering risk. Swipe a suggestion right to review it, or tap Simulate to test-run the real transaction for free. Nothing is traded until you approve it in your wallet. No wallet handy? View any address, read-only.',
  },
]

/** A short tour over the live map. Skip, Done and the back button all end it. */
export function Guide({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0)
  const step = STEPS[i]
  const last = i === STEPS.length - 1
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <SafeAreaView edges={['bottom']}>
          <View style={s.card}>
            <View style={s.dots} accessibilityLabel={`Step ${i + 1} of ${STEPS.length}`}>
              {STEPS.map((_, k) => (
                <View key={k} style={[s.dot, k === i && s.dotOn]} />
              ))}
            </View>
            {step.art && <View style={s.art}>{step.art}</View>}
            <Text style={s.title}>{step.title}</Text>
            <Text style={s.body}>{step.body}</Text>
            <View style={s.row}>
              {last ? (
                <View />
              ) : (
                <Pressable style={s.skip} hitSlop={8} accessibilityRole="button" onPress={onClose}>
                  <Text style={s.skipText}>Skip</Text>
                </Pressable>
              )}
              <Pressable style={s.next} accessibilityRole="button" onPress={() => (last ? onClose() : setI(i + 1))}>
                <Text style={s.nextText}>{last ? 'Done' : 'Next'}</Text>
              </Pressable>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  )
}

function MiniCandle({ color, wick, body, lift }: { color: string; wick: number; body: number; lift: number }) {
  return (
    <View style={{ height: wick, width: 20, alignItems: 'center' }}>
      <View style={{ width: 3, height: wick, backgroundColor: color, opacity: 0.8 }} />
      <View style={{ position: 'absolute', bottom: lift, width: 20, height: body, backgroundColor: color }} />
    </View>
  )
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  card: {
    margin: 12,
    padding: 20,
    gap: 12,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 22,
  },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.line },
  dotOn: { width: 18, backgroundColor: theme.accent },
  art: { alignItems: 'center', paddingVertical: 6 },
  title: { color: theme.text, fontSize: 20, fontWeight: '800' },
  body: { color: theme.muted, fontSize: 14, lineHeight: 21 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  skip: { paddingVertical: 12, paddingHorizontal: 8 },
  skipText: { color: theme.muted, fontSize: 15, fontWeight: '600' },
  next: { backgroundColor: theme.accent, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 32 },
  nextText: { color: theme.bg, fontSize: 15, fontWeight: '800' },
})
