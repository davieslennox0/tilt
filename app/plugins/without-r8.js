const { withGradleProperties } = require('expo/config-plugins')

// Expo's template turns R8 on for release builds. It strips constructors that are only called by reflection:
// expo-gl's GLView (native crash when the terrain opens). Nitro, quick-crypto and Mobile Wallet Adapter
// ship no keep rules either, so keep R8 off.
module.exports = (config) =>
  withGradleProperties(config, (c) => {
    const key = 'android.enableMinifyInReleaseBuilds'
    c.modResults = c.modResults.filter((p) => !(p.type === 'property' && p.key === key))
    c.modResults.push({ type: 'property', key, value: 'false' })
    return c
  })
