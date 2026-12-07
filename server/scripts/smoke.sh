#!/usr/bin/env bash
# Smoke test: start the server, hit /health and a real wallet scan, print a summary.
# Usage: scripts/smoke.sh <pubkey> [base_url]
set -euo pipefail
PK=${1:?pubkey}; BASE=${2:-http://127.0.0.1:8790}
curl -s "$BASE/health" | python3 -m json.tool | head -40
start=$(date +%s.%N)
curl -s "$BASE/wallet/$PK/scan" > /tmp/tilt-scan.json
echo "scan took $(echo "$(date +%s.%N) - $start" | bc)s"
python3 - << 'PY'
import json
j = json.load(open('/tmp/tilt-scan.json'))
if 'holdings' not in j: print(j); raise SystemExit(1)
print('counts', j['counts'], 'total $%.2f' % j['totalUsd'])
for h in j['holdings'][:15]:
    p = h['pool'] or {}
    print(f"{h['symbol'][:10]:10} {h['program']:9} ${h['valueUsd']:>12,.2f} w={h['weight']:.3f} dark={h['dark']!s:5} pool={p.get('name')} reserve=${p.get('reserveUsd') or 0:,.0f}")
PY
