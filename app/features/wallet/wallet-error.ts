export type WalletAction = 'connect' | 'sign'

const text = (error: unknown) => {
  const e = (error ?? {}) as { code?: unknown; message?: string; name?: string }
  return `${String(e.code ?? '')} ${e.name ?? ''} ${e.message ?? String(error)}`
}
/** The wallet took the request but never answered. */
export const timedOut = (error: unknown) => /Timed out waiting for response/i.test(text(error))

/** Turns raw Mobile Wallet Adapter / Java errors into something a person can act on. */
export function walletMessage(error: unknown, action: WalletAction): string {
  const e = (error ?? {}) as { code?: unknown }
  const raw = text(error)

  if (/WALLET_NOT_FOUND|ActivityNotFound/i.test(raw)) {
    return 'No Solana wallet found. Install Phantom, Solflare or Seed Vault first.'
  }
  // The link to the wallet dropped while it still owed us an answer.
  if (/CancellationException|cancell?ed/i.test(raw)) {
    return action === 'connect'
      ? 'Your wallet closed without answering. Tap Connect again; the second try usually works.'
      : 'Wallet closed before it replied. Check your wallet history before trying again: the swap may have been sent.'
  }
  if (/timed? ?out|TimeoutException/i.test(raw)) {
    return action === 'connect'
      ? "Your wallet didn't respond. Open it once, unlock it, then come back and try again."
      : "Your wallet didn't respond. Check your wallet history before trying again: the swap may have been sent."
  }
  if (e.code === -1 || e.code === -3) {
    return action === 'connect' ? 'Connection declined in your wallet.' : 'Declined in your wallet. Nothing was sent.'
  }
  if (e.code === -5) return 'Too many swaps at once for your wallet. Try a smaller batch.'
  if (/insufficient|no record of a prior credit/i.test(raw))
    return 'Not enough SOL for the network fee. Add a little SOL and try again.'
  if (/blockhash|block height exceeded/i.test(raw))
    return 'The quote expired before it was sent. Refresh it and try again.'
  if (action === 'sign' && (e.code === -2 || e.code === -4)) {
    return "Your wallet couldn't send this swap. Check your wallet history, then refresh the quote."
  }
  // the details went to our crash log; they mean nothing on a phone screen
  return 'Your wallet reported a problem. Try again.'
}
