const TIMEOUT_MS = 30_000

/**
 * GET with a time limit. React Native waits forever on a dropped connection, which leaves a spinner that never ends.
 * Only for reading data: a request that builds or records a swap must not be given up on halfway.
 */
export async function fetchData(url: string, headers?: Record<string, string>): Promise<Response> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
  try {
    return await fetch(url, { headers, signal: abort.signal })
  } catch (e) {
    throw abort.signal.aborted ? new Error('No reply from Tilt. Check your connection and try again.') : e
  } finally {
    clearTimeout(timer)
  }
}
