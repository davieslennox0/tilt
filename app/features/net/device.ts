import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'tilt:device'
let id: Promise<string> | undefined

async function load(): Promise<string> {
  const saved = await AsyncStorage.getItem(KEY).catch(() => null)
  if (saved) return saved
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
  await AsyncStorage.setItem(KEY, fresh).catch(() => {})
  return fresh
}

/** A random id made on first launch. The server uses it to show plans and activity only on the phone that made them. */
export const deviceHeaders = async () => ({ 'x-tilt-device': await (id ??= load()) })
