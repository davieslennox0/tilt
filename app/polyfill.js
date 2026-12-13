// Order matters: web3.js and Mobile Wallet Adapter read these globals when they load.
import 'react-native-get-random-values'
import { install } from 'react-native-quick-crypto'

install() // global.Buffer + global.crypto

const missing = ['Buffer', 'TextEncoder', 'TextDecoder', 'URL'].filter((k) => typeof globalThis[k] === 'undefined')
if (typeof globalThis.crypto?.getRandomValues !== 'function') missing.push('crypto.getRandomValues')
if (missing.length) throw new Error(`Missing runtime globals: ${missing.join(', ')}`)
