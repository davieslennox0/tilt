import React, { useCallback, useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { theme } from '@/constants/theme'
import { ConnectScreen } from '@/features/scan/connect-screen'
import { ScanScreen } from '@/features/scan/scan-screen'
import { TerrainScreen } from '@/features/terrain/terrain-screen'
import { ActivityScreen, ActivityTab } from '@/features/activity/activity-screen'
import { useNotificationTaps, usePushRegistration } from '@/features/push/use-push-registration'

export default function HomeScreen() {
  const { account } = useMobileWallet()
  const [view, setView] = useState<'terrain' | 'list' | 'activity'>('terrain')
  const owner = account?.address.toString()
  const [tab, setTab] = useState<ActivityTab>('all')
  const pushToken = usePushRegistration(owner)
  useNotificationTaps(
    useCallback((data: Record<string, unknown>) => {
      setTab(data.type === 'twap' ? 'twap' : data.type === 'alert' ? 'alerts' : 'all')
      setView('activity')
    }, []),
  )
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      {!owner ? (
        <ConnectScreen />
      ) : view === 'terrain' ? (
        <TerrainScreen
          owner={owner}
          onShowList={() => setView('list')}
          onShowActivity={() => (setTab('all'), setView('activity'))}
          pushToken={pushToken}
        />
      ) : view === 'activity' ? (
        <ActivityScreen key={tab} owner={owner} initialTab={tab} onBack={() => setView('terrain')} />
      ) : (
        <ScanScreen owner={owner} onBack={() => setView('terrain')} />
      )}
    </SafeAreaView>
  )
}
