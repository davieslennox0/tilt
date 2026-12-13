import { AppRegistry } from 'react-native'
import { CrashScreen, installCrashHandler, reportCrash } from './crash-guard'

installCrashHandler()

// require(), not import: imports are hoisted above the handler and can't be caught.
try {
  require('./polyfill')
  require('expo-router/entry')
} catch (error) {
  reportCrash(error, 'startup')
  const e = error instanceof Error ? error : new Error(String(error))
  AppRegistry.registerComponent('main', () => () => <CrashScreen error={e} />)
}
