#!/bin/bash
. demo/lib.sh
adb install -r tilt.apk; size 540x1020 210; open_app; sleep 25
tap "Explore the market first ›"; sleep 25; tap Skip; sleep 8; shot a0
adb shell input swipe 150 450 400 450 900; sleep 8; shot a1-quick
adb shell input swipe 150 450 400 450 6000; sleep 8; shot a2-6s
adb shell input motionevent DOWN 150 450; for x in 170 200 240 280 320 360 400; do adb shell input motionevent MOVE $x 450; sleep 0.4; done; adb shell input motionevent UP 400 450; sleep 8; shot a3-steps
adb shell input swipe 270 400 270 520 900; sleep 8; shot a4-vertical
adb logcat -d | grep ReactNativeJS | tail -20 > out/log.txt; true
