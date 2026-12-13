import React, { useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { theme } from '@/constants/theme'
import { ConnectScreen } from '@/features/scan/connect-screen'
import { ScanScreen } from '@/features/scan/scan-screen'
import { TerrainScreen } from '@/features/terrain/terrain-screen'

export default function HomeScreen() {
  const { account } = useMobileWallet()
  const [view, setView] = useState<'terrain' | 'list'>('terrain')
  const owner = account?.address.toString()
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      {!owner ? (
        <ConnectScreen />
      ) : view === 'terrain' ? (
        <TerrainScreen owner={owner} onShowList={() => setView('list')} />
      ) : (
        <ScanScreen owner={owner} onBack={() => setView('terrain')} />
      )}
    </SafeAreaView>
  )
}
