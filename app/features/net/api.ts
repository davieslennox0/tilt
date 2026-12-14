import { AppConfig } from '@/constants/app-config'
import { deviceHeaders } from './device'
import { fetchData } from './fetch-data'

/**
 * JSON from the Tilt API; with a body it's a POST. Errors carry the server's code, so show them through `explain`.
 * Only reads have a time limit: a request that builds or records a swap must not be given up on halfway.
 */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const url = `${AppConfig.apiUrl}${path}`
  const headers = await deviceHeaders()
  const res =
    body === undefined
      ? await fetchData(url, headers)
      : await fetch(url, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
  const j = await res.json().catch(() => null)
  if (res.ok && j) return j as T
  throw new Error(j?.error ? `${j.error}${j.errors?.[0] ? `: ${j.errors[0].error}` : ''}` : `HTTP ${res.status}`)
}
