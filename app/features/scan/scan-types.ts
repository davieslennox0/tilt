// Mirrors server/src/routes/wallet.ts (ScanResult). Keep in sync.
export type Pool = {
  address: string
  name: string
  dex: string | null
  reserveUsd: number
  volume24hUsd: number
  baseIsToken: boolean
  url: string
}

export type Holding = {
  mint: string
  program: 'native' | 'spl' | 'token2022'
  symbol: string
  name: string
  image: string | null
  decimals: number
  amount: number
  priceUsd: number
  /** V = amount × price */
  quotedUsd: number
  /** liquidation-adjusted value (CPMM estimate or Jupiter quote) */
  exitUsd: number
  exitSource: 'cpmm' | 'jupiter' | 'none'
  illiquid: boolean
  dust: boolean
  weight: number
  cgCoinId: string | null
  dark: boolean
  warning: string | null
  pool: Pool | null
}

export type ScanResult = {
  /** an older answer, served because the data source is down */
  stale?: boolean
  owner: string
  scannedAt: string
  totals: { quotedUsd: number; exitUsd: number }
  dust: { count: number; dark: number; quotedUsd: number; exitUsd: number }
  counts: { holdings: number; illiquid: number }
  /** non-dust holdings only */
  holdings: Holding[]
}
