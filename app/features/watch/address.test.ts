import { describe, expect, it } from 'vitest'
import { DEMO_WALLET, findAddress } from './address'

const A = '8hEfZqTvub16bkKbYEqkVtav5V9k26qptBNNVFAJGWue'
describe('findAddress', () => {
  it('takes an address as pasted, with spaces or inside an explorer link', () => {
    expect(findAddress(A)).toBe(A)
    expect(findAddress(`  ${A}\n`)).toBe(A)
    expect(findAddress(`https://solscan.io/account/${A}?cluster=mainnet`)).toBe(A)
  })
  it('refuses anything else', () => {
    for (const bad of ['', 'toly.sol', '0x52908400098527886E0F7030069857D2E4169EE7', A.slice(0, 20), '1'.repeat(44)])
      expect(findAddress(bad)).toBeNull()
  })
  it('ships a valid demo wallet', () => expect(findAddress(DEMO_WALLET)).toBe(DEMO_WALLET))
})
