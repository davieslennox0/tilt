import { useCallback, useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'tilt:guide-seen'

/** Opens by itself the first time, then only when asked. */
export function useGuide() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((seen) => {
        if (!seen) setOpen(true)
      })
      .catch(() => {})
  }, [])
  const close = useCallback(() => {
    setOpen(false)
    AsyncStorage.setItem(KEY, '1').catch(() => {})
  }, [])
  return { open, show: useCallback(() => setOpen(true), []), close }
}
