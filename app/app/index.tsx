import React from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { theme } from '@/constants/theme'
import { ConnectScreen } from '@/features/scan/connect-screen'
import { ScanScreen } from '@/features/scan/scan-screen'

export default function HomeScreen() {
  const { account } = useMobileWallet()
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      {account ? <ScanScreen owner={account.address.toString()} /> : <ConnectScreen />}
    </SafeAreaView>
  )
}
