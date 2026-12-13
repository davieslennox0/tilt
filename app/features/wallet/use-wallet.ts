import { useCallback } from 'react'
import { AppState } from 'react-native'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { reportCrash } from '@/crash-guard'
import { WalletAction, walletMessage } from './wallet-error'

type NativeError = Error & {
  code?: unknown
  nativeStackAndroid?: { class: string; methodName: string; lineNumber: number }[]
}

/** Runs one wallet session. On failure, sends the full error to /crash and throws a readable one. */
async function session<T>(action: WalletAction, run: () => Promise<T>): Promise<T> {
  const start = Date.now()
  // When the wallet covered Tilt and when Tilt came back: tells "closed by hand" from "wallet hung up".
  const states: string[] = []
  const sub = AppState.addEventListener('change', (s) => states.push(`${s}@${Date.now() - start}ms`))
  try {
    return await run()
  } catch (error) {
    const e = (error instanceof Error ? error : new Error(String(error))) as NativeError
    const native = (e.nativeStackAndroid ?? []).map((f) => `  at ${f.class}.${f.methodName}:${f.lineNumber}`).join('\n')
    const report = new Error(`[${String(e.code ?? 'no code')}] ${e.message} after ${Date.now() - start}ms`)
    report.stack = `app state: ${states.join(', ') || 'never left Tilt'}\n${e.stack ?? ''}\nnative:\n${native}`
    reportCrash(report, `wallet-${action}`)
    throw new Error(walletMessage(error, action))
  } finally {
    sub.remove()
  }
}

/** useMobileWallet with readable errors and reporting. Use this one for anything that opens the wallet. */
export function useWallet() {
  const wallet = useMobileWallet()
  const { connect, signAndSendTransactions } = wallet
  return {
    ...wallet,
    connect: useCallback(() => session('connect', connect), [connect]),
    signAndSendTransactions: useCallback(
      (...args: Parameters<typeof signAndSendTransactions>) => session('sign', () => signAndSendTransactions(...args)),
      [signAndSendTransactions],
    ) as typeof signAndSendTransactions,
  }
}
