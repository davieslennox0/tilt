import { describe, expect, it } from 'vitest'
import { timedOut, walletMessage } from './wallet-error'

describe('walletMessage', () => {
  it('hides the raw Java cancellation', () => {
    const e = Object.assign(new Error('java.util.concurrent.CancellationException'), { code: 'EUNSPECIFIED' })
    expect(walletMessage(e, 'connect')).toMatch(/Tap Connect again/)
  })
  it('warns about a possible double send when signing', () => {
    const e = new Error('java.util.concurrent.CancellationException')
    expect(walletMessage(e, 'sign')).toMatch(/may have been sent/)
  })
  it('retries only a wallet that took the request and went silent', () => {
    expect(timedOut({ code: 'Timed out waiting for response', message: 'java.util.concurrent.TimeoutException' })).toBe(
      true,
    )
    expect(timedOut(new Error('java.util.concurrent.CancellationException'))).toBe(false)
    expect(timedOut({ code: -1, message: 'declined' })).toBe(false)
  })
  it('covers missing wallet, timeout, decline and unknown errors', () => {
    expect(walletMessage({ code: 'ERROR_WALLET_NOT_FOUND', message: 'x' }, 'connect')).toMatch(/No Solana wallet/)
    expect(walletMessage(new Error('Timed out waiting for response'), 'connect')).toMatch(/unlock it/)
    expect(walletMessage({ code: -1, message: 'authorization request declined' }, 'connect')).toMatch(/declined/)
    expect(walletMessage(new Error('odd'), 'connect')).toBe('Your wallet reported a problem. Try again.')
    expect(walletMessage({ code: -4, message: 'x' }, 'sign')).toMatch(/refresh the quote/)
    expect(walletMessage(new Error('Attempt to debit: insufficient lamports'), 'sign')).toMatch(/Not enough SOL/)
  })
})
