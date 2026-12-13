import React, { Suspense, useCallback, useState } from 'react'
import { ActivityIndicator } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { theme } from '@/constants/theme'
import { ConnectScreen } from '@/features/scan/connect-screen'
import { ScanScreen } from '@/features/scan/scan-screen'
import { TerrainBoundary } from '@/features/terrain/terrain-boundary'
import { ActivityScreen, ActivityTab } from '@/features/activity/activity-screen'
import { useNotificationTaps, usePushRegistration } from '@/features/push/use-push-registration'

// three.js and expo-gl load only when the terrain is opened, so a GL failure can't stop the app opening.
const TerrainScreen = React.lazy(() =>
  import('@/features/terrain/terrain-screen').then((m) => ({ default: m.TerrainScreen })),
)

export default function HomeScreen() {
  const { account } = useMobileWallet()
  const [view, setView] = useState<'terrain' | 'list' | 'activity'>('terrain')
  // the market can be explored without a wallet
  const [exploring, setExploring] = useState(false)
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
      {!owner && !exploring ? (
        <ConnectScreen onExplore={() => setExploring(true)} />
      ) : !owner || view === 'terrain' ? (
        <TerrainBoundary
          onFallback={() => (owner ? setView('list') : setExploring(false))}
          fallbackLabel={owner ? 'Show holdings instead' : 'Back'}
        >
          <Suspense fallback={<ActivityIndicator style={{ flex: 1 }} color={theme.accent} />}>
            <TerrainScreen
              owner={owner}
              onShowList={() => setView('list')}
              onShowActivity={() => (setTab('all'), setView('activity'))}
              pushToken={pushToken}
            />
          </Suspense>
        </TerrainBoundary>
      ) : view === 'activity' ? (
        <ActivityScreen key={tab} owner={owner} initialTab={tab} onBack={() => setView('terrain')} />
      ) : (
        <ScanScreen owner={owner} onBack={() => setView('terrain')} />
      )}
    </SafeAreaView>
  )
}
