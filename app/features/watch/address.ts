import { PublicKey } from '@solana/web3.js'

/** An active public wallet holding SOL, memecoins and a tokenized stock. Viewing it is read-only. */
export const DEMO_WALLET = 'DEMO_ADDRESS'

/** The address in pasted text: alone, with spaces around it, or inside an explorer link. Null when there is none. */
export function findAddress(text: string): string | null {
  for (const word of text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g) ?? []) {
    try {
      return new PublicKey(word).toBase58()
    } catch {
      // right characters, wrong length: keep looking
    }
  }
  return null
}
