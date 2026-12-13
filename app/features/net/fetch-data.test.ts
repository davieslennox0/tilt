import { afterEach, expect, it, vi } from 'vitest'
import { fetchData } from './fetch-data'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('gives up on a connection that never answers', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    (_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('Aborted')))),
  )
  const result = expect(fetchData('https://example.com')).rejects.toThrow('No reply from Tilt')
  await vi.advanceTimersByTimeAsync(30_000)
  await result
})
