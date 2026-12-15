#!/bin/bash
. demo/lib.sh
adb install -r tilt.apk; size 540x1020 210; open_app; sleep 25
tap "Explore the market first ›"; sleep 25; tap Skip; sleep 8; shot b0
# tap across the map until a candle opens its panel
n=0
for y in 480 520 450 550 420; do for x in 270 230 310 190 350; do adb shell input tap $x $y; sleep 5; n=$((n+1)); adb exec-out screencap -p > out/cur.png
python3 -I -c "
import zlib,struct,sys
" ; adb shell dumpsys activity top | grep -c . >/dev/null; cp out/cur.png out/b$n.png; [ $n -ge 6 ] && break 2; done; done
true
