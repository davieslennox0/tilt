// Generates docs/coingecko-endpoints.md from src/coingecko/endpoints.ts
import { mkdirSync, writeFileSync } from 'node:fs'
import { ENDPOINTS } from '../src/coingecko/endpoints.js'

const ttl = (ms: number) => (ms >= 60_000 ? `${ms / 60_000} min` : `${ms / 1000} s`)
const rows = Object.entries(ENDPOINTS).map(
  ([id, e]) => `| \`${e.path}\` | ${e.purpose} | ${ttl(e.ttlMs)} | ${e.phase} | \`${id}\` |`,
)
const md = `# CoinGecko endpoints used by Tilt

Base: \`https://pro-api.coingecko.com/api/v3\`, header \`x-cg-pro-api-key\` (server-side only; the app never calls CoinGecko).
All calls go through one token bucket (\`CG_RPM\`, 500/min, confirmed by \`GET /key\`) and a two-tier cache (in-memory LRU + SQLite).

_Generated from \`server/src/coingecko/endpoints.ts\` by \`npm run cg:docs\`. Do not edit by hand._

| Endpoint | Purpose | Cache TTL | Phase | id |
|---|---|---|---|---|
${rows.join('\n')}
`
mkdirSync(new URL('../../docs/', import.meta.url), { recursive: true })
writeFileSync(new URL('../../docs/coingecko-endpoints.md', import.meta.url), md)
console.log(md)
