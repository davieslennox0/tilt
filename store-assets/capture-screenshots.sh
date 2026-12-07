#!/usr/bin/env bash
# Capture Solana dApp Store screenshots from a phone running the Tilt dev/preview build.
# Run on a computer with adb and the phone connected (USB debugging on). Not on the VPS.
#   ./capture-screenshots.sh            -> store-assets/screenshots/01.png ... 08.png
# For each shot: navigate the phone to the screen, then press Enter here. Type "q" to stop.
# The store wants 4–8 portrait screenshots; at least 1080px wide is best (Seeker is 1080x2400).
set -euo pipefail
cd "$(dirname "$0")"
command -v adb >/dev/null || { echo "adb not found (install Android platform-tools)"; exit 1; }
adb get-state >/dev/null 2>&1 || { echo "no device: plug in the phone and allow USB debugging"; exit 1; }
mkdir -p screenshots
SHOTS=(
  "Connect screen"
  "Terrain (24h) with tethers visible"
  "Terrain after dragging the slider to Defensive"
  "Node sheet: tap a holding (metrics, safe max order)"
  "Copilot hedge card"
  "Execution confirm sheet (legs, impact, slippage)"
  "TWAP progress ring"
  "Alerts / Activity"
)
# Clean status bar: demo mode (fixed time, full battery, no notifications)
adb shell settings put global sysui_demo_allowed 1 >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command enter >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941 >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false >/dev/null
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false >/dev/null
trap 'adb shell am broadcast -a com.android.systemui.demo -e command exit >/dev/null' EXIT
i=1
for label in "${SHOTS[@]}"; do
  n=$(printf "%02d" $i)
  read -r -p "[$n] $label: navigate there, press Enter (s = skip, q = quit) " k
  [[ $k == q ]] && break
  [[ $k == s ]] && continue
  adb exec-out screencap -p > "screenshots/$n.png"
  echo "  saved screenshots/$n.png"
  i=$((i+1))
done
echo "Done. Copy the best 4–8 into ../site/src/shots/ to show them on the landing page, then run site/build.sh."
