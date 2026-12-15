mkdir -p out
P=com.syketex.tilt
demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
bar() { adb shell settings put global sysui_demo_allowed 1; demo enter; demo clock -e hhmm 0941; demo battery -e level 100 -e plugged false; demo network -e wifi show -e level 4 -e fully true -e mobile hide; demo notifications -e visible false; }
shot() { adb exec-out screencap -p > "out/$1.png"; }
size() { adb shell wm size $1; adb shell wm density $2; sleep 4; bar; }
find_xy() {
  for k in 1 2 3; do adb shell uiautomator dump /sdcard/u.xml 2>&1 | grep -q dumped && break; sleep 2; done; adb shell cat /sdcard/u.xml > out/ui.xml
  python3 - "$1" "$2" << 'PY'
import re,sys
import xml.etree.ElementTree as E
try: r=E.parse('out/ui.xml')
except Exception: sys.exit()
q=sys.argv[1].lower()
m=[n for n in r.iter('node') if q in (n.get('text','').lower(), n.get('content-desc','').lower())] or [n for n in r.iter('node') if n.get('text','').lower().startswith(q)]
if m:
    n=m[-1] if sys.argv[2]=='last' else m[0]
    a,b,c,d=map(int,re.findall(r'\d+',n.get('bounds'))); print((a+c)//2,(b+d)//2)
PY
}
tap() { for i in 1 2 3 4 5; do XY=$(find_xy "$1" "$2"); [ -n "$XY" ] && { echo "tap '$1' $XY"; adb shell input tap $XY; return 0; }; sleep 2; done; echo "NOT FOUND: $1"; cp out/ui.xml "out/missing-${1// /_}.xml"; return 1; }
open_app() { adb shell am start -W -n $P/.MainActivity >/dev/null; }
# rec name seconds: records while the caller drives the UI in the background
rec() { adb shell screenrecord --bit-rate 12000000 --time-limit $2 /sdcard/$1.mp4; adb pull -q /sdcard/$1.mp4 out/$1.mp4; adb shell rm /sdcard/$1.mp4; }
