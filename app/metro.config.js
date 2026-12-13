const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
config.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', 'metro') }),
]

// @react-three/fiber does require('three'), which resolves to three.cjs. That file calls Node's
// process.emitWarning() on load and crashes React Native, so always use the ES module build.
const threeEsm = path.join(__dirname, 'node_modules', 'three', 'build', 'three.module.js')
const upstream = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, name, platform) =>
  name === 'three'
    ? { type: 'sourceFile', filePath: threeEsm }
    : (upstream ?? context.resolveRequest)(context, name, platform)

module.exports = config
