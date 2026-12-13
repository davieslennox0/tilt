import { useCallback, useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'tilt:market-picks'
/** Mirrors MAX_PICKS in server/src/routes/market.ts. */
export const MAX_PICKS = 10

/** Assets the user added to the market map, remembered between launches. */
export function usePicks() {
  const [picks, setPicks] = useState<string[]>([])
  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((v) => {
        const saved: unknown = v ? JSON.parse(v) : []
        if (Array.isArray(saved)) setPicks(saved.filter((m) => typeof m === 'string').slice(0, MAX_PICKS))
      })
      .catch(() => {})
  }, [])
  const save = useCallback((next: string[]) => {
    setPicks(next)
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {})
  }, [])
  return {
    picks,
    add: useCallback(
      (m: string) => !picks.includes(m) && picks.length < MAX_PICKS && save([...picks, m]),
      [picks, save],
    ),
    remove: useCallback((m: string) => save(picks.filter((p) => p !== m)), [picks, save]),
  }
}
