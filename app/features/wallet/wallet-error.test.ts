import { describe, expect, it } from 'vitest'
import { walletMessage } from './wallet-error'

describe('walletMessage', () => {
  it('hides the raw Java cancellation', () => {
    const e = Object.assign(new Error('java.util.concurrent.CancellationException'), { code: 'EUNSPECIFIED' })
    expect(walletMessage(e, 'connect')).toBe('Wallet closed — try again')
  })
  it('warns about a possible double send when signing', () => {
    const e = new Error('java.util.concurrent.CancellationException')
    expect(walletMessage(e, 'sign')).toMatch(/may have been sent/)
  })
  it('covers missing wallet, timeout, decline and unknown errors', () => {
    expect(walletMessage({ code: 'ERROR_WALLET_NOT_FOUND', message: 'x' }, 'connect')).toMatch(/No Solana wallet/)
    expect(walletMessage(new Error('Timed out waiting for response'), 'connect')).toMatch(/Unlock it/)
    expect(walletMessage({ code: -1, message: 'authorization request declined' }, 'connect')).toMatch(/declined/)
    expect(walletMessage(new Error('odd'), 'connect')).toBe('odd')
  })
})
