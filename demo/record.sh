#!/bin/bash
. demo/lib.sh
W=${SIZE%%x*}; H=${SIZE#*x}; H=${H%% *}
X() { echo $((W * $1 / 1000)); }; Y() { echo $((H * $1 / 1000)); }
START() { N=$1; adb shell screenrecord --bit-rate 10000000 --time-limit 178 /sdcard/$N.mp4 & RP=$!; sleep 1.5; T0=$(date +%s.%N); note start; }
note() { echo "$N $(echo "$(date +%s.%N) - $T0" | bc) $*" | tee -a out/times.txt; }
STOP() { note stop; adb shell pkill -2 screenrecord; wait $RP; sleep 1; adb pull -q /sdcard/$N.mp4 out/$N.mp4; adb shell rm /sdcard/$N.mp4; ls -la out/$N.mp4; }
hit() { note "tap $*"; adb shell input tap $1 $2; }
drag() { note "drag $*"; adb shell input swipe $*; note dragged; }
at() { XY=$(find_xy "$1" "$2"); echo "at '$1' = ${XY:-none}"; }
# a software GPU is slow enough for Android to kill the app as "not responding": give it 20x longer
adb root; sleep 4; adb wait-for-device; adb shell setprop ro.hw_timeout_multiplier 20; adb shell stop; sleep 3; adb shell start; sleep 5
for i in $(seq 60); do [ "$(adb shell getprop init.svc.bootanim | tr -d '\r')" = stopped ] && adb shell pm path android >/dev/null 2>&1 && break; sleep 3; done; sleep 20
adb shell getprop ro.hw_timeout_multiplier; adb shell input keyevent 82
adb shell settings put global hide_error_dialogs 1
adb install -r tilt.apk || exit 1; adb install -r wallet.apk
size $SIZE
open_app; sleep 25; shot 00-connect
tap "Explore the market first ›"; sleep 25; tap Skip; sleep 8; shot 01-market
# coordinates first: a dump takes seconds, and must not happen on camera
for t in 5m 1h 24h 7d 30d; do at $t; eval "T_$t='$XY'"; done
at "US market Open ›"; [ -z "$XY" ] && at "US market Closed ›"; PILL=$XY
for t in "$T_5m" "$T_1h" "$T_7d" "$T_30d" "$T_24h"; do adb shell input tap $t; sleep 9; done   # warm every range
MY=$(Y 440)
START 02; sleep 2; drag $(X 250) $MY $(X 700) $MY 110000; sleep 2; STOP
START 03; sleep 2; for t in "$T_5m" "$T_1h" "$T_7d" "$T_30d"; do hit $t; sleep 11; done; STOP
adb shell input tap $T_24h; sleep 6
START 04; sleep 2; hit $PILL; sleep 12; drag $(X 650) $MY $(X 300) $MY 80000; sleep 2; STOP; shot 04-drift
adb shell input keyevent BACK; sleep 5; shot 05-back
at "Try a demo wallet"
START 06; sleep 1; hit $XY; sleep 45; drag $(X 250) $MY $(X 650) $MY 80000; sleep 1; STOP; shot 06-portfolio
tap Skip; sleep 2
# the Risk Dial's knob sits just under its label
at Balanced; cp out/ui.xml out/portfolio.xml
DIAL=$(python3 - << 'PY'
import re,xml.etree.ElementTree as E
b={n.get('text'):list(map(int,re.findall(r'\d+',n.get('bounds')))) for n in E.parse('out/portfolio.xml').iter('node') if n.get('text')}
k=b.get('Balanced',[0,0,0,0]); h=k[3]-k[1]; x=(k[0]+k[2])//2; y=k[3]+h
print(x,y,int(x*1.72),y+int(h*.5))
PY
); echo "dial $DIAL"
at "Simulate" ; SIM=$XY; CY=$((${SIM##* } - H * 30 / 1000))
START 08; sleep 2; drag $DIAL 45000; sleep 15; STOP; shot 08-dial
START 09; sleep 14; STOP; shot 09-card
START 10; sleep 2; drag $(X 250) $CY $(X 850) $CY 900; sleep 28; STOP; shot 10-sim
at "Simulate it in slices over time (TWAP)"; [ -z "$XY" ] && { adb shell input tap $SIM; sleep 25; at "Simulate it in slices over time (TWAP)"; }
START 11; sleep 1; hit $XY; sleep 28; STOP; shot 11-twap
tap Done; sleep 3
# a held stock: its candle, history and selling cost
tap Market; sleep 20; at NVDAx last; shot 07-before
START 07; sleep 2; hit $XY; sleep 40; STOP; shot 07-focus
tap Back; sleep 8; adb shell input keyevent BACK; sleep 6; shot 05-connect
at "Connect wallet"; CONNECT=$XY
START 05; sleep 2; hit $CONNECT; sleep 12; shot 05-wallet; at "Authorize"; hit $XY; sleep 25; STOP; shot 05-after
adb logcat -d | grep -E "ReactNativeJS|AndroidRuntime|ANR in" | tail -60 > out/log.txt
true
