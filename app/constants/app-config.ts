import { clusterApiUrl } from '@solana/web3.js'
import { SolanaCluster } from '@wallet-ui/react-native-web3js'

export class AppConfig {
  static name = 'Tilt'
  /** MWA identity URI shown by the wallet. Must be an absolute https URI. */
  static uri = process.env.EXPO_PUBLIC_APP_URI ?? 'https://pitchook.xyz'
  /** Tilt backend. The app never calls CoinGecko directly. */
  static apiUrl = (process.env.EXPO_PUBLIC_API_URL ?? 'https://api.pitchook.xyz').replace(/\/$/, '')
  static networks: SolanaCluster[] = [
    {
      id: 'solana:mainnet',
      label: 'Mainnet',
      url: process.env.EXPO_PUBLIC_RPC_URL ?? clusterApiUrl('mainnet-beta'),
    },
  ]
}
