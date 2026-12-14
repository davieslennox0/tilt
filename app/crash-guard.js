// Last line of defence for JS failures. Must not import app code: it has to work when the app doesn't.
// (Native crashes, e.g. a missing .so, kill the process before JS runs and cannot be caught here.)
import React from 'react'
import { AppRegistry, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

const API = (process.env.EXPO_PUBLIC_API_URL ?? 'https://api.pitchook.xyz').replace(/\/$/, '')
const VERSION = '1.0.0'

let fatal = null
const listeners = new Set()
const seen = new Set()

// Wallet addresses, mints and signatures never leave the phone in a crash report.
const redact = (s) => String(s ?? '').replace(/\b[1-9A-HJ-NP-Za-km-z]{32,88}\b/g, '[redacted]')

const toError = (e) => (e instanceof Error ? e : new Error(typeof e === 'string' ? e : JSON.stringify(e)))

export function reportCrash(error, where, componentStack) {
  try {
    const e = toError(error)
    console.error(`[tilt-crash] ${where}: ${e.message}\n${e.stack ?? ''}`)
    const key = `${where}:${e.message}`
    if (seen.has(key) || seen.size > 10) return
    seen.add(key)
    fetch(`${API}/crash`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        where,
        message: redact(e.message).slice(0, 2000),
        stack: redact(e.stack).slice(0, 8000),
        componentStack: redact(componentStack).slice(0, 4000),
        appVersion: VERSION,
        platform: Platform.OS,
        osVersion: String(Platform.Version),
        device: [Platform.constants?.Manufacturer, Platform.constants?.Model].filter(Boolean).join(' '),
      }),
    }).catch(() => {})
  } catch {
    // reporting must never throw
  }
}

export function installCrashHandler() {
  const utils = globalThis.ErrorUtils
  const previous = utils?.getGlobalHandler?.()
  utils?.setGlobalHandler?.((error, isFatal) => {
    if (__DEV__) return previous?.(error, isFatal)
    reportCrash(error, isFatal ? 'global-fatal' : 'global')
    // The default release handler kills the process. Show the error instead.
    if (isFatal) {
      fatal = toError(error)
      listeners.forEach((l) => l(fatal))
    }
  })
  // Wraps every root component, so it also covers expo-router and the providers.
  AppRegistry.setWrapperComponentProvider?.(() => CrashBoundary)
}

export class CrashBoundary extends React.Component {
  state = { error: fatal }
  static getDerivedStateFromError(error) {
    return { error: toError(error) }
  }
  componentDidCatch(error, info) {
    reportCrash(error, 'boundary', info?.componentStack)
  }
  onFatal = (error) => this.setState({ error })
  componentDidMount() {
    listeners.add(this.onFatal)
    if (fatal && !this.state.error) this.setState({ error: fatal })
  }
  componentWillUnmount() {
    listeners.delete(this.onFatal)
  }
  retry = () => {
    fatal = null
    this.setState({ error: null })
  }
  render() {
    if (this.state.error) return <CrashScreen error={this.state.error} onRetry={this.retry} />
    return this.props.children
  }
}

export class CrashScreen extends React.Component {
  componentDidMount() {
    try {
      require('expo-splash-screen').hide()
    } catch {
      // splash already gone
    }
  }
  render() {
    const { error, onRetry } = this.props
    return (
      <View style={s.screen}>
        <Text style={s.title}>Tilt hit an error</Text>
        <Text style={s.hint}>Please screenshot this. It was also sent to us, without your wallet address.</Text>
        <ScrollView style={s.box}>
          <Text selectable style={s.message}>
            {error.message}
          </Text>
          <Text selectable style={s.stack}>
            {error.stack}
          </Text>
        </ScrollView>
        {onRetry ? (
          <Pressable style={s.btn} onPress={onRetry}>
            <Text style={s.btnText}>Try again</Text>
          </Pressable>
        ) : null}
      </View>
    )
  }
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0b0d10', padding: 20, paddingTop: 64, paddingBottom: 48, gap: 12 },
  title: { fontFamily: 'Inter', color: '#f87171', fontSize: 22, fontWeight: '800' },
  hint: { fontFamily: 'Inter', color: '#8a93a0', fontSize: 13 },
  box: { flex: 1, backgroundColor: '#14171c', borderRadius: 12, padding: 12 },
  message: { fontFamily: 'Inter', color: '#eef1f5', fontSize: 14, fontWeight: '700', marginBottom: 10 },
  stack: { fontFamily: 'JetBrains Mono', color: '#8a93a0', fontSize: 11 },
  btn: { backgroundColor: '#4ade80', borderRadius: 12, padding: 14, alignItems: 'center' },
  btnText: { fontFamily: 'Inter', color: '#0b0d10', fontWeight: '800' },
})
