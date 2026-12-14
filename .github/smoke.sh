#!/bin/bash
mkdir -p out
P=com.syketex.tilt
adb shell settings put global hide_error_dialogs 1
adb shell wm size 540x1200; adb shell wm density 240; sleep 3
shot() { adb exec-out screencap -p > "out/$1.png"; }
top() { echo "[$1] top: $(adb shell dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity')"; }
tap() { # tap text (exact, case-insensitive); $2=last picks the last match
  for i in 1 2 3 4 5; do
    adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb shell cat /sdcard/u.xml > out/ui.xml
    XY=$(python3 - "$1" "$2" << 'PY'
import re,sys
import xml.etree.ElementTree as E
try: r=E.parse('out/ui.xml')
except Exception: sys.exit()
m=[n for n in r.iter('node') if sys.argv[1].lower() in (n.get('text','').lower(), n.get('content-desc','').lower())]
if m:
    n=m[-1] if sys.argv[2]=='last' else m[0]
    a,b,c,d=map(int,re.findall(r'\d+',n.get('bounds'))); print((a+c)//2,(b+d)//2)
PY
)
    if [ -n "$XY" ]; then echo "tap '$1' at $XY"; adb shell input tap $XY; return 0; fi
    sleep 2
  done
  echo "NOT FOUND: $1"; return 1
}
finish() {
  adb logcat -d > out/logcat.txt; adb logcat -b crash -d > out/crash.txt
  echo "== crash buffer"; head -40 out/crash.txt
  echo "== js"; grep -E "ReactNativeJS" out/logcat.txt | cut -c1-260 | head -30
  adb shell pidof $P || { echo "APP DEAD"; exit 1; }
}
TABY=240
adb install -r d.apk; adb logcat -c
wallet() { adb shell am force-stop $P; adb shell am start -W -a android.intent.action.VIEW -d "tilt:///?w=$1" $P >/dev/null; }
mem() { echo "mem $1: $(adb shell dumpsys meminfo $P | grep -E 'TOTAL PSS|Native Heap  ' | tr -s ' ' | head -2 | tr '\n' '|')"; }
# no wallet: connect screen, market, back to connect screen
wallet none; sleep 12; shot 01-connect; tap "Explore the market first ›"; sleep 18; tap "Skip"; sleep 6; shot 02-market-nowallet
tap "My portfolio"; sleep 3; shot 03-portfolio-nowallet; tap "Connect wallet" last; sleep 4; shot 04-no-wallet-app
adb shell input keyevent 4; sleep 3; top back-explore; shot 05-back-to-connect
# wallet: every timeframe x filter
wallet 8hEfZqTvub16bkKbYEqkVtav5V9k26qptBNNVFAJGWue; sleep 22; shot 06-market
for t in 5m 1h 7d 30d; do tap $t; sleep 10; shot 10-$t-all; tap "xStocks"; sleep 3; shot 10-$t-xstocks; tap "Crypto"; sleep 3; shot 10-$t-crypto; tap "All"; sleep 2; done
tap "24h"; sleep 4; tap "US market Closed ›" || tap "US market Open ›"; sleep 5; shot 11-drift; tap "All"; sleep 2
tap "Search"; sleep 5; tap "Search assets"; sleep 1; adb shell input text nvda; sleep 7; shot 12-search; tap "NVDAx" last; sleep 12; shot 13-focus
tap "Buy"; sleep 2; tap "Review swap"; sleep 8; shot 14-buy-no-usdc; tap "Cancel"; sleep 1; adb shell input keyevent 4; sleep 3; top back-focus; shot 15-back-from-focus
# portfolio, TWAP
tap "My portfolio"; sleep 22; shot 20-portfolio
adb shell input swipe 120 1000 470 1000 250; sleep 9; shot 21-confirm; sleep 22; shot 22-expired
tap "Split into smaller swaps over time (TWAP)"; sleep 2; tap "Schedule TWAP"; sleep 9; shot 23-twap-made; tap "Done"; sleep 4; shot 24-banner
wallet 8hEfZqTvub16bkKbYEqkVtav5V9k26qptBNNVFAJGWue; sleep 22; shot 25-banner-after-restart
tap "Activity ›"; sleep 5; shot 26-activity; tap "TWAP"; sleep 3; shot 27-twap-tab; tap "Sign slice 1"; sleep 14; shot 28-sign-no-wallet
tap "Cancel plan"; sleep 5; shot 29-cancelled
adb shell input keyevent 4; sleep 4; top back-activity; shot 30-back-from-activity
tap "Wallet ›"; sleep 9; shot 31-wallet; adb shell input keyevent 4; sleep 3; top back-wallet
# 20 tab switches
mem before; for i in $(seq 20); do adb shell input tap 400 $TABY; sleep 1; adb shell input tap 140 $TABY; sleep 1; done; sleep 5; mem after20
for i in $(seq 20); do adb shell input tap 400 $TABY; sleep 1; adb shell input tap 140 $TABY; sleep 1; done; sleep 5; mem after40; shot 32-after-switching
# offline: last data stays with a Stale tag, a view never loaded explains itself
adb shell svc wifi disable; adb shell svc data disable; sleep 2; tap "Wallet ›"; sleep 25; shot 40-offline-wallet; adb shell input keyevent 4; sleep 60; shot 41-offline-market
tap "Activity ›"; sleep 3; tap "TWAP"; sleep 2; shot 42-offline-twap
adb shell svc wifi enable; adb shell svc data enable; sleep 12; adb shell input keyevent 4
# big fonts
adb shell settings put system font_scale 1.3; wallet 8hEfZqTvub16bkKbYEqkVtav5V9k26qptBNNVFAJGWue; sleep 22; shot 50-bigfont-market; tap "My portfolio"; sleep 20; shot 51-bigfont-portfolio; adb shell settings put system font_scale 1.0
# other wallets
wallet 11111111111111111111111111111112; sleep 12; tap "My portfolio"; sleep 25; shot 60-many-tokens; tap "Wallet ›"; sleep 10; shot 61-many-tokens-list
wallet BDwVe8kinogyLZ4AQwA4yf1FdvEmSca6YLKNojBp6mvm; sleep 12; tap "My portfolio"; sleep 12; shot 62-dust; tap "Wallet ›"; sleep 7; shot 63-dust-list
wallet 7YttLkHDoNj9wyDur5pM1ejNaAvT9X4eqaYcHQqtj2G5; sleep 12; tap "My portfolio"; sleep 12; shot 64-other
wallet 4Nd1mYQ7XyJ5h8cEVRbKpT3wzGfLs2aUqo6DvBkHnCtW; sleep 12; tap "My portfolio"; sleep 12; shot 65-empty; tap "Wallet ›"; sleep 7; shot 66-empty-list
adb shell input keyevent 4; sleep 2; adb shell input keyevent 4; sleep 3; top back-exits
finish
