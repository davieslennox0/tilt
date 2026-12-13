import { useEffect, useState } from 'react'
import { Platform } from 'react-native'
import * as Notifications from 'expo-notifications'
import * as Device from 'expo-device'
import Constants from 'expo-constants'
import { AppConfig } from '@/constants/app-config'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

/**
 * Ask for notification permission, get the Expo push token and register it for this
 * wallet's alerts. Needs an EAS projectId (set by `eas init`); without one this is a no-op.
 */
export function usePushRegistration(owner: string | undefined) {
  const [token, setToken] = useState<string | null>(null)
  useEffect(() => {
    if (!owner || !Device.isDevice) return
    let cancelled = false
    ;(async () => {
      try {
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('default', {
            name: 'Tilt alerts',
            importance: Notifications.AndroidImportance.HIGH,
            lightColor: '#4ade80',
          })
        }
        const perm = await Notifications.getPermissionsAsync()
        const status = perm.granted ? 'granted' : (await Notifications.requestPermissionsAsync()).status
        if (status !== 'granted') return
        const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId
        if (!projectId) return
        const t = (await Notifications.getExpoPushTokenAsync({ projectId })).data
        if (cancelled) return
        setToken(t)
        await fetch(`${AppConfig.apiUrl}/alerts/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ owner, pushToken: t }),
        })
      } catch {
        // push is optional: alerts still show in Activity
      }
    })()
    return () => {
      cancelled = true
    }
  }, [owner])
  return token
}

/** Calls `onOpen` with the notification's data when the user taps a Tilt push. */
export function useNotificationTaps(onOpen: (data: Record<string, unknown>) => void) {
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((r) =>
      onOpen(r.notification.request.content.data ?? {}),
    )
    return () => sub.remove()
  }, [onOpen])
}
