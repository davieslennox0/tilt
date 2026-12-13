/** Expo push (https://docs.expo.dev/push-notifications/sending-notifications/). Best effort: never throws. */
export type PushMessage = { to: string; title: string; body: string; data?: Record<string, unknown> }

export const isExpoToken = (t: string) => /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(t)

export async function sendPush(msgs: PushMessage[], accessToken?: string, f: typeof fetch = fetch): Promise<number> {
  const valid = msgs.filter((m) => isExpoToken(m.to))
  if (!valid.length) return 0
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' }
  if (accessToken) headers.authorization = `Bearer ${accessToken}`
  try {
    const res = await f('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers,
      body: JSON.stringify(valid.map((m) => ({ ...m, sound: 'default', priority: 'high', channelId: 'default' }))),
      signal: AbortSignal.timeout(10_000),
    })
    return res.ok ? valid.length : 0
  } catch {
    return 0
  }
}
