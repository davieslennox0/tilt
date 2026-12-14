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
H=haqq6qnVBCZt97amh9VUFZRFCkD6NJxoYifacCuqqqq
# drag the Risk Dial's knob towards Defensive
dial() {
  adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb shell cat /sdcard/u.xml > out/ui.xml
  adb shell input swipe $(python3 - << 'PY'
import re,xml.etree.ElementTree as E
b={n.get('text'):list(map(int,re.findall(r'\d+',n.get('bounds')))) for n in E.parse('out/ui.xml').iter('node') if n.get('text')}
k=next((b[t] for t in ('Balanced','Degen','Defensive') if t in b),[0,0,0,0]); h=k[3]-k[1]; w=2*(k[0]+k[2])//2
x=(k[0]+k[2])//2; y=k[3]+int(h*1.0)
print(x,y,int(x*1.75),y+int(h*1.6),900)
PY
)
}
if [ "$MODE" = small ]; then
adb shell wm size 540x1200; adb shell wm density 240; sleep 3
wallet none; sleep 14; shot v1-connect
tap "View any wallet"; sleep 2; shot v2-sheet; tap "Solana address"; adb shell input text nonsense; tap "View wallet"; sleep 2; shot v3-bad; adb shell input keyevent 4; sleep 1; adb shell input keyevent 4; sleep 2; shot v4-back
tap "Try a demo wallet"; sleep 16; tap "Skip"; sleep 22; shot v5-demo; dial; sleep 7; shot v6-dial
tap "Simulate"; sleep 5; shot v7-sim-loading; sleep 14; shot v8-sim; tap "Done"; sleep 2; adb shell input swipe 120 1040 470 1040 250; sleep 14; shot v9-swipe-sim; tap "Done"; sleep 2
tap "Wallet ›"; sleep 10; shot v10-list; adb shell input keyevent 4; sleep 3
tap "Market"; sleep 14; shot v11-market; tap "Search"; sleep 4; tap "Search assets"; sleep 1; adb shell input text spyx; sleep 7; tap "SPYx" last; sleep 14; shot v12-focus
tap "Buy"; sleep 2; shot v13-buy; tap "Simulate"; sleep 12; shot v14-buy-sim; tap "Done"; sleep 1; adb shell input keyevent 4; sleep 3
adb shell am force-stop $P; adb shell am start -W -a android.intent.action.VIEW -d "tilt:///?w=none" $P >/dev/null; sleep 35; shot v15-remembered
adb shell input keyevent 4; sleep 4; shot v16-back-to-connect; top v16; tap "Connect wallet"; sleep 5; shot v17-connect-works
# connected wallet: everything that was there before
wallet $W; sleep 24; shot c1-market; tap "My portfolio"; sleep 24; shot c2-portfolio; tap "Simulate"; sleep 18; shot c3-sim; tap "Done"; sleep 2
adb shell input swipe 120 1040 470 1040 250; sleep 12; shot c4-confirm; tap "Split into smaller swaps over time (TWAP)"; sleep 4; tap "Schedule TWAP"; sleep 14; tap "Done"; sleep 5; shot c5-banner
tap "Activity ›"; sleep 5; tap "TWAP"; sleep 3; tap "Sign slice 1"; sleep 16; shot c6-sign; tap "Cancel plan"; sleep 7; shot c7-cancelled; adb shell input keyevent 4; sleep 4
tap "My portfolio"; sleep 8; tap "View any wallet ›"; sleep 2; tap "Try a demo wallet"; sleep 25; shot c8-viewing; adb shell input keyevent 4; sleep 12; shot c9-own-again; tap "Wallet ›"; sleep 9; shot c10-wallet
wallet BDwVe8kinogyLZ4AQwA4yf1FdvEmSca6YLKNojBp6mvm; sleep 14; tap "My portfolio"; sleep 14; shot r5-dust; tap "Wallet ›"; sleep 7; shot r6-dust-list
adb shell settings put system font_scale 1.3; wallet none; sleep 14; shot r7-bigfont-connect; tap "Try a demo wallet"; sleep 35; shot r8-bigfont; tap "Simulate"; sleep 18; shot r9-bigfont-sim; adb shell settings put system font_scale 1.0
else
bar; wallet $H; sleep 20; tap "Skip"; sleep 25; shot s1-market; tap "7d"; sleep 16; shot s1b-7d; tap "30d"; sleep 16; shot s1c-30d; tap "24h"; sleep 8
tap "US market Open ›" || tap "US market Closed ›"; sleep 12; shot s5-drift; tap "All"; sleep 4
tap "Search"; sleep 5; tap "Search assets"; sleep 1; adb shell input text nvda; sleep 8; tap "NVDAx" last; sleep 20; shot s4-focus; adb shell input keyevent 4; sleep 5
tap "My portfolio"; sleep 35; shot s2-portfolio; dial; sleep 10; shot s2b-dial
tap "Simulate"; sleep 25; shot s3-sim; tap "Done"; sleep 3
tap "7d"; sleep 25; shot s2c-7d; tap "24h"; sleep 10
XY=$(python3 -c "print('240 2080 960 2080')"); adb shell input swipe $XY 250; sleep 14; shot s3b-confirm
tap "Split into smaller swaps over time (TWAP)"; sleep 4; shot s6a-twap; tap "Schedule TWAP"; sleep 16; shot s6b-made; tap "Done"; sleep 6; tap "Activity ›"; sleep 6; tap "TWAP"; sleep 4; shot s6-twap; tap "Cancel plan"; sleep 5
fi
finish
