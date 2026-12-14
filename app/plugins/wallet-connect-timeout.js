const fs = require('fs')
const path = require('path')

// Phantom sometimes takes a connect request and never answers. The library then waits 90 s behind an invisible
// wallet window. Give "authorize" 40 s and close that window, so Tilt can ask again.
// Signing keeps the full 90 s: giving up early there could hide a swap that was sent.
const FILE = 'android/src/main/java/com/solanamobile/mobilewalletadapter/reactnative/SolanaMobileWalletAdapterModule.kt'
const EDITS = [
  [
    '.methodCall(method, convertMapToJson(params), CLIENT_TIMEOUT_MS)',
    '.methodCall(method, convertMapToJson(params), if (method == "authorize") 40000 else CLIENT_TIMEOUT_MS)',
  ],
  [
    'promise.reject("Timed out waiting for response", e)',
    'if (method == "authorize") reactApplicationContext.currentActivity?.finishActivity(REQUEST_LOCAL_ASSOCIATION)\n' +
      '                    promise.reject("Timed out waiting for response", e)',
  ],
]

module.exports = (config) => {
  const file = path.join(__dirname, '../node_modules/@solana-mobile/mobile-wallet-adapter-protocol', FILE)
  let src = fs.readFileSync(file, 'utf8')
  for (const [from, to] of EDITS) {
    if (src.includes(to)) continue
    if (src.split(from).length !== 2) throw new Error(`wallet-connect-timeout: the library changed, can't find ${from}`)
    src = src.replace(from, to)
  }
  fs.writeFileSync(file, src)
  return config
}
