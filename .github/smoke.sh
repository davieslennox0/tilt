#!/bin/bash
mkdir -p out
P=com.syketex.tilt
adb shell settings put global hide_error_dialogs 0
adb shell settings put global sysui_demo_allowed 1
demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
bar() { demo enter; demo clock -e hhmm 0941; demo battery -e level 100 -e plugged false; demo network -e wifi show -e level 4 -e mobile hide; demo notifications -e visible false; }
alive() { adb get-state >/dev/null 2>&1 || { echo "EMULATOR GONE"; exit 7; }; }
calm() { adb shell uiautomator dump /sdcard/w.xml >/dev/null 2>&1; W1=$(adb shell cat /sdcard/w.xml | grep -oE 'text="Wait"[^>]*bounds="[^"]*"' | grep -oE "\[[0-9]+,[0-9]+\]" | head -1 | tr -d "[]" | tr , " "); [ -n "$W1" ] && { echo "WAIT DIALOG"; adb shell input tap $(echo $W1 | awk '{print $1+30, $2+30}'); sleep 12; }; }
shot() { alive; calm;  adb exec-out screencap -p > "out/$1.png"; }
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
# guide dismissed and data warmed at a light resolution, then the real thing
adb shell wm size 540x1200; adb shell wm density 240; sleep 3
wallet $H; sleep 25; tap "Skip"; sleep 5; tap "My portfolio"; sleep 25; shot warm; adb shell am force-stop $P
adb shell wm size reset; adb shell wm density reset; sleep 6; bar; adb shell wm size; adb shell wm density
calm() { for k in 1 2 3; do adb shell dumpsys window | grep -q "Application Not Responding" || return 0; echo "WAIT DIALOG"; adb shell input tap 316 1334; sleep 15; done; }
press() { calm; echo "press $1 $2"; adb shell input tap $1 $2; sleep $3; calm; }
wallet $H; sleep 50
case $MODE in p*)
press 785 416 75; shot s2-portfolio; calm; adb shell input swipe 540 1638 900 1690 1200; sleep 20; shot s2-dial
press 899 2080 30; shot s3-sim; press 540 2175 30; shot s6-twap; press 540 2175 30; shot s6-other;;
d*)
press 830 317 50; shot s5-drift; sleep 15; shot s5-drift2;;
*)
shot s1-market; press 850 2090 40; shot s4-focus; sleep 20; shot s4-focus2;;
esac
finish
