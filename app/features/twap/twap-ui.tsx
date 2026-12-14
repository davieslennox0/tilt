import React, { useEffect, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native'
import { Text } from '@/components/text'
import * as Haptics from 'expo-haptics'
import { SafeAreaView } from 'react-native-safe-area-context'
import { theme } from '@/constants/theme'
import type { Card } from '@/features/copilot/copilot-types'
import { explain } from '@/features/net/errors'
import { Twap, useCancelTwap, useCreateTwap, useSignSlice, useTwaps } from './use-twap'

const mins = (ms: number) => Math.max(0, Math.round(ms / 60_000))

/** Confirm sheet for a TWAP card: the plan is created server-side, slices are signed one by one. */
export function TwapConfirm({
  owner,
  card,
  pushToken,
  onClose,
}: {
  owner: string
  card: Card | null
  pushToken: string | null
  onClose: () => void
}) {
  const create = useCreateTwap(owner, pushToken)
  const [made, setMade] = useState<Twap | null>(null)
  useEffect(() => {
    if (!card) {
      setMade(null)
      create.reset()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card])
  if (!card) return null
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <SafeAreaView edges={['bottom']} style={s.sheet}>
        <Text style={s.title}>{made ? 'TWAP scheduled' : 'Exit in slices'}</Text>
        <Text style={s.body}>{card.headline}</Text>
        {made ? (
          <Text style={s.body}>
            {made.slices} slices, one every {mins(made.intervalMs)} min. The first is ready now.{' '}
            {made.hasPush ? "We'll notify you when each slice is due." : 'Open Tilt to sign each slice (push is off).'}
          </Text>
        ) : (
          <Text style={s.body}>
            Selling all at once would cost about {card.est_impact_bps} bps of price impact. Tilt splits it into smaller
            slices spaced out so the pool can refill. Each slice is re-quoted and you sign it in your wallet.
          </Text>
        )}
        {create.error ? (
          <Text style={[s.body, { color: theme.danger }]}>{explain((create.error as Error).message)}</Text>
        ) : null}
        <View style={s.row}>
          <Pressable style={s.ghost} onPress={onClose}>
            <Text style={s.ghostText}>{made ? 'Done' : 'Cancel'}</Text>
          </Pressable>
          {!made && (
            <Pressable
              style={s.primary}
              disabled={create.isPending}
              onPress={() =>
                create.mutate(card, {
                  onSuccess: (r) => {
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
                    setMade(r.twap)
                  },
                })
              }
            >
              {create.isPending ? (
                <ActivityIndicator color={theme.bg} />
              ) : (
                <Text style={s.primaryText}>Schedule TWAP</Text>
              )}
            </Pressable>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  )
}

/** One row per plan: progress, next slice time, sign / cancel. */
export function TwapRow({ owner, t }: { owner: string; t: Twap }) {
  const sign = useSignSlice(owner)
  const cancel = useCancelTwap(owner)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(i)
  }, [])
  const due = t.status === 'active' && now >= t.nextAt - 30_000
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={s.cardTitle} numberOfLines={1}>
          {t.headline}
        </Text>
        <Text style={s.muted}>
          {t.done}/{t.slices}
        </Text>
      </View>
      <View style={s.bar}>
        <View style={[s.fill, { width: `${(t.done / t.slices) * 100}%` }]} />
      </View>
      <Text style={s.muted}>
        {t.status !== 'active'
          ? t.status === 'done'
            ? 'Finished'
            : 'Cancelled'
          : due
            ? `Slice ${t.done + 1} is ready`
            : `Next slice in ${mins(t.nextAt - now)} min`}
      </Text>
      {t.status === 'active' && (sign.error || cancel.error) ? (
        <Text style={[s.muted, { color: theme.danger }]}>{explain((sign.error ?? cancel.error)?.message)}</Text>
      ) : null}
      {t.status === 'active' && (
        <View style={s.row}>
          <Pressable style={s.ghost} disabled={cancel.isPending} onPress={() => cancel.mutate(t)}>
            <Text style={s.ghostText}>Cancel plan</Text>
          </Pressable>
          <Pressable
            style={[s.primary, !due && { opacity: 0.4 }]}
            disabled={!due || sign.isPending}
            onPress={() => sign.mutate(t)}
          >
            {sign.isPending ? (
              <ActivityIndicator color={theme.bg} />
            ) : (
              <Text style={s.primaryText}>Sign slice {t.done + 1}</Text>
            )}
          </Pressable>
        </View>
      )}
    </View>
  )
}

/** Thin banner on the terrain when a slice is waiting for a signature. */
export function TwapBanner({ owner, onOpen }: { owner: string; onOpen: () => void }) {
  const q = useTwaps(owner)
  const active = (q.data ?? []).filter((t) => t.status === 'active')
  if (!active.length) return null
  const due = active.filter((t) => Date.now() >= t.nextAt - 30_000)
  return (
    <Pressable style={[s.banner, due.length > 0 && { borderColor: theme.warn }]} onPress={onOpen}>
      <Text style={[s.bannerText, { flex: 1 }, due.length > 0 && { color: theme.warn }]} numberOfLines={1}>
        {due.length
          ? `TWAP slice ready to sign · ${due[0].headline}`
          : `${active.length} TWAP plan${active.length > 1 ? 's' : ''} running`}
      </Text>
      <Text style={[s.bannerText, due.length > 0 && { color: theme.warn }]}>›</Text>
    </Pressable>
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
    gap: 12,
  },
  title: { color: theme.text, fontSize: 20, fontWeight: '800' },
  body: { color: theme.muted, fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  primary: {
    backgroundColor: theme.accent,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minWidth: 130,
    alignItems: 'center',
  },
  primaryText: { color: theme.bg, fontWeight: '800' },
  ghost: { borderWidth: 1, borderColor: theme.line, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  ghostText: { color: theme.text },
  card: { backgroundColor: theme.card, borderRadius: 12, borderWidth: 1, borderColor: theme.line, padding: 12, gap: 8 },
  cardTitle: { color: theme.text, fontWeight: '700', flex: 1 },
  muted: { color: theme.muted, fontSize: 12 },
  bar: { height: 6, borderRadius: 3, backgroundColor: theme.line, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: theme.accent },
  banner: {
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 12,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  bannerText: { color: theme.muted, fontSize: 12, fontWeight: '600' },
})
