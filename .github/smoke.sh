#!/bin/bash
mkdir -p out
P=com.syketex.tilt
adb shell settings put global hide_error_dialogs 1
adb shell settings put global sysui_demo_allowed 1
demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
bar() { demo enter; demo clock -e hhmm 0941; demo battery -e level 100 -e plugged false; demo network -e wifi show -e level 4 -e mobile hide; demo notifications -e visible false; }
alive() { adb get-state >/dev/null 2>&1 || { echo "EMULATOR GONE"; exit 7; }; }
shot() { alive;  adb exec-out screencap -p > "out/$1.png"; }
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
W=8hEfZqTvub16bkKbYEqkVtav5V9k26qptBNNVFAJGWue
if [ "$MODE" = small ]; then
# same screens at 360dp, plain and with big fonts
adb shell wm size 540x1200; adb shell wm density 240; sleep 3
wallet 11111111111111111111111111111112; sleep 14; tap "My portfolio"; sleep 28; shot r3-many; tap "Wallet ›"; sleep 10; shot r4-many-list
wallet BDwVe8kinogyLZ4AQwA4yf1FdvEmSca6YLKNojBp6mvm; sleep 12; tap "My portfolio"; sleep 12; shot r5-dust; tap "Wallet ›"; sleep 7; shot r6-dust-list
adb shell settings put system font_scale 1.3; wallet $W; sleep 22; tap "My portfolio"; sleep 25; shot r7-bigfont; tap "Wallet ›"; sleep 8; shot r8-bigfont-list; adb shell settings put system font_scale 1.0
wallet $W; sleep 25; tap "My portfolio"; sleep 25; adb shell input swipe 120 1000 470 1000 250; sleep 12; shot r9-confirm
tap "Split into smaller swaps over time (TWAP)"; sleep 4; tap "Schedule TWAP"; sleep 12; tap "Done"; sleep 5; shot r10-banner
tap "Activity ›"; sleep 5; tap "TWAP"; sleep 3; tap "Sign slice 1"; sleep 14; tap "Cancel plan"; sleep 7; shot r11-cancelled; adb shell input keyevent 4; sleep 4; tap "Wallet ›"; sleep 9; shot r12-wallet
else
bar
wallet none; sleep 15; tap "Explore the market first ›"; sleep 22; tap "Skip"; sleep 8; shot s1-market
wallet $W; sleep 35; shot s1b-market; tap "7d"; sleep 14; shot s1c-market7d; tap "30d"; sleep 14; shot s1d-market30d; tap "24h"; sleep 6
tap "US market Closed ›" || tap "US market Open ›"; sleep 10; shot s5-drift; tap "All"; sleep 3
tap "Search"; sleep 5; tap "Search assets"; sleep 1; adb shell input text nvda; sleep 8; tap "NVDAx" last; sleep 18; shot s4-focus; adb shell input keyevent 4; sleep 4
tap "My portfolio"; sleep 30; shot s2-portfolio
# Risk Dial to Defensive
adb shell input swipe 540 1535 980 1640 900; sleep 9; shot s2b-dial; adb shell input swipe 540 1545 900 1590 900; sleep 8; shot s2c-dial
wallet $W; sleep 25; tap "My portfolio"; sleep 30; shot s2d-portfolio
adb shell input swipe 240 2000 960 2000 250; sleep 12; shot s3-hedge; sleep 22
tap "Split into smaller swaps over time (TWAP)"; sleep 4; shot s6a-twap-setup; tap "Schedule TWAP"; sleep 12; shot s6b-twap-made; tap "Done"; sleep 6; shot s6c-banner
tap "Activity ›"; sleep 6; tap "TWAP"; sleep 4; shot s6-twap; tap "Sign slice 1"; sleep 14; tap "Cancel plan"; sleep 7; shot r1-cancelled
adb shell input keyevent 4; sleep 4; tap "Wallet ›"; sleep 12; shot r2-wallet
fi
finish
