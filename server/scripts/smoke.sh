#!/usr/bin/env bash
# Smoke test: start the server, hit /health and a real wallet scan, print a summary.
# Usage: scripts/smoke.sh <pubkey> [base_url]
set -euo pipefail
PK=${1:?pubkey}; BASE=${2:-http://127.0.0.1:8790}
curl -s "$BASE/health" | python3 -m json.tool | head -40
start=$(( $(date +%s%N)/1000000 ))
curl -s "$BASE/wallet/$PK/scan" > /tmp/tilt-scan.json
echo "scan took $(( $(date +%s%N)/1000000 - start )) ms"
python3 - << 'PY'
import json
j = json.load(open('/tmp/tilt-scan.json'))
if 'holdings' not in j: print(j); raise SystemExit(1)
t = j['totals']; d = j['dust']
print(f"core={j['counts']['holdings']} illiquid={j['counts']['illiquid']} exit=${t['exitUsd']:,.2f} quoted=${t['quotedUsd']:,.2f} | dust={d['count']} (dark {d['dark']}) quoted=${d['quotedUsd']:,.2f}")
for h in j['holdings'][:15]:
    p = h['pool'] or {}
    print(f"{h['symbol'][:10]:10} {h['program']:9} exit=${h['exitUsd']:>12,.2f} quoted=${h['quotedUsd']:>12,.2f} {h['exitSource']:7} illiq={h['illiquid']!s:5} w={h['weight']:.3f} pool={p.get('name')} reserve=${p.get('reserveUsd') or 0:,.0f}")
PY
