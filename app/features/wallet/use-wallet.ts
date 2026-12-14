import { useCallback, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { useAuthorization, useMobileWallet } from '@wallet-ui/react-native-web3js'
import { reportCrash } from '@/crash-guard'
import { timedOut, WalletAction, walletMessage } from './wallet-error'

type NativeError = Error & {
  code?: unknown
  nativeStackAndroid?: { class: string; methodName: string; lineNumber: number }[]
}

let busy = false
const watchers = new Set<() => void>()
const setBusy = (b: boolean) => {
  busy = b
  watchers.forEach((w) => w())
}
/** True while a wallet session is open. The 3D map stops drawing then, so the reply isn't kept waiting. */
export const useWalletBusy = () =>
  useSyncExternalStore(
    (w) => (watchers.add(w), () => watchers.delete(w)),
    () => busy,
  )

/** Resolves once Tilt is in front again, or after 3 s. */
const inFront = () =>
  new Promise<void>((done) => {
    if (AppState.currentState === 'active') return done()
    const finish = () => {
      clearTimeout(timer)
      sub.remove()
      done()
    }
    const timer = setTimeout(finish, 3_000)
    const sub = AppState.addEventListener('change', (s) => s === 'active' && finish())
  })

/** A connection slower than this is reported even when it works, to show which step was slow. */
const SLOW_MS = 15_000

/** Runs one wallet session. On failure, sends the full error to /crash and throws a readable one. */
async function session<T>(action: WalletAction, run: (mark: (step: string) => void) => Promise<T>): Promise<T> {
  const start = Date.now()
  // When the wallet covered Tilt and when Tilt came back: tells "closed by hand" from "wallet hung up".
  const states: string[] = []
  const sub = AppState.addEventListener('change', (s) => states.push(`${s}@${Date.now() - start}ms`))
  setBusy(true)
  try {
    const result = await run((step) => states.push(`${step}@${Date.now() - start}ms`))
    if (Date.now() - start > SLOW_MS) {
      const report = new Error(`slow ${action}: ${Date.now() - start}ms`)
      report.stack = `app state: ${states.join(', ')}`
      reportCrash(report, `wallet-${action}-slow`)
    }
    return result
  } catch (error) {
    const e = (error instanceof Error ? error : new Error(String(error))) as NativeError
    const native = (e.nativeStackAndroid ?? []).map((f) => `  at ${f.class}.${f.methodName}:${f.lineNumber}`).join('\n')
    const report = new Error(`[${String(e.code ?? 'no code')}] ${e.message} after ${Date.now() - start}ms`)
    report.stack = `app state: ${states.join(', ') || 'never left Tilt'}\n${e.stack ?? ''}\nnative:\n${native}`
    reportCrash(report, `wallet-${action}`)
    throw new Error(walletMessage(error, action))
  } finally {
    setBusy(false)
    sub.remove()
  }
}

/** useMobileWallet with readable errors and reporting. Use this one for anything that opens the wallet. */
export function useWallet() {
  const wallet = useMobileWallet()
  const { connectAnd, signAndSendTransactions, chain, identity, store } = wallet
  const { authorizeSession } = useAuthorization({ chain, identity, store })
  return {
    ...wallet,
    connect: useCallback(
      () =>
        session('connect', async (mark) => {
          const attempt = () =>
            connectAnd(async (w) => {
              mark('linked') // the wallet is up and talking to us; from here it waits for approval
              const account = await authorizeSession(w)
              mark('approved')
              return account
            })
          try {
            return await attempt()
          } catch (e) {
            // Phantom can take a request and never answer; asking again works. Connecting twice is harmless.
            if (!timedOut(e)) throw e
            mark('retry')
            await inFront()
            return attempt()
          }
        }),
      [connectAnd, authorizeSession],
    ),
    signAndSendTransactions: useCallback(
      (...args: Parameters<typeof signAndSendTransactions>) => session('sign', () => signAndSendTransactions(...args)),
      [signAndSendTransactions],
    ) as typeof signAndSendTransactions,
  }
}
