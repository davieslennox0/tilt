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
  valueUsd: number
  liquidValueUsd: number
  illiquid: boolean
  weight: number
  cgCoinId: string | null
  dark: boolean
  warning: string | null
  pool: Pool | null
}

export type ScanResult = {
  owner: string
  scannedAt: string
  totalUsd: number
  quotedTotalUsd: number
  counts: { holdings: number; priced: number; dark: number; illiquid: number }
  holdings: Holding[]
}
