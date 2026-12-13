export type WalletAction = 'connect' | 'sign'

/** Turns raw Mobile Wallet Adapter / Java errors into something a person can act on. */
export function walletMessage(error: unknown, action: WalletAction): string {
  const e = (error ?? {}) as { code?: unknown; message?: string; name?: string }
  const raw = `${String(e.code ?? '')} ${e.name ?? ''} ${e.message ?? String(error)}`

  if (/WALLET_NOT_FOUND|ActivityNotFound/i.test(raw)) {
    return 'No Solana wallet found. Install Phantom, Solflare or Seed Vault first.'
  }
  // The link to the wallet dropped while it still owed us an answer.
  if (/CancellationException|cancell?ed/i.test(raw)) {
    return action === 'connect'
      ? 'Wallet closed — try again'
      : 'Wallet closed before it replied. Check your wallet history before trying again: the swap may have been sent.'
  }
  if (/timed? ?out|TimeoutException/i.test(raw)) {
    return action === 'connect'
      ? "Your wallet didn't respond. Unlock it, then try again."
      : "Your wallet didn't respond. Check your wallet history before trying again: the swap may have been sent."
  }
  if (e.code === -1 || e.code === -3) {
    return action === 'connect' ? 'Connection declined in your wallet.' : 'Declined in your wallet. Nothing was sent.'
  }
  return e.message || 'Wallet error. Try again.'
}
