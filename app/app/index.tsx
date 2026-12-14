import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { theme } from '@/constants/theme'
import { ConnectScreen } from '@/features/scan/connect-screen'
import { ScanScreen } from '@/features/scan/scan-screen'
import { TerrainBoundary } from '@/features/terrain/terrain-boundary'
import { ActivityScreen, ActivityTab } from '@/features/activity/activity-screen'
import { useWatch, WatchProvider } from '@/features/watch/watch'
import { useNotificationTaps, usePushRegistration } from '@/features/push/use-push-registration'

// three.js and expo-gl load only when the terrain is opened, so a GL failure can't stop the app opening.
const TerrainScreen = React.lazy(() =>
  import('@/features/terrain/terrain-screen').then((m) => ({ default: m.TerrainScreen })),
)

export default function HomeScreen() {
  const { account } = useMobileWallet()
  const { w } = useLocalSearchParams<{ w?: string }>()
  const own = account?.address.toString() ?? (w && w !== 'none' ? w : undefined)
  return (
    <WatchProvider own={own}>
      <Home own={own} />
    </WatchProvider>
  )
}

function Home({ own }: { own?: string }) {
  const { watched, stop } = useWatch()
  const [view, setView] = useState<'terrain' | 'list' | 'activity'>('terrain')
  // the market can be explored without a wallet
  const [exploring, setExploring] = useState(false)
  // everything on screen follows this address; only the connected one can sign
  const owner = watched ?? own
  const [tab, setTab] = useState<ActivityTab>('all')
  const qc = useQueryClient()
  // disconnecting or switching wallets starts clean: first screen, nothing kept from the previous wallet
  const last = useRef(owner)
  useEffect(() => {
    if (last.current === owner) return
    if (last.current) {
      const gone = last.current
      qc.removeQueries({ predicate: (q) => q.queryKey.includes(gone) })
    }
    last.current = owner
    setView('terrain')
    setExploring(false)
  }, [owner, qc])
  // back returns to the map, then ends viewing or exploring, and only then leaves Tilt
  const onMap = !owner || view === 'terrain'
  const inner = !onMap || !!watched || (!owner && exploring)
  useEffect(() => {
    if (!inner) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!onMap) setView('terrain')
      else if (watched) stop()
      else setExploring(false)
      return true
    })
    return () => sub.remove()
  }, [inner, onMap, watched, stop])
  const pushToken = usePushRegistration(own)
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
