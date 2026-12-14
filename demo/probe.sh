#!/bin/bash
. demo/lib.sh
adb install -r tilt.apk || exit 1; adb install -r wallet.apk
adb shell getprop ro.product.cpu.abilist
size 720x1360 280
open_app; sleep 25; shot 0-start
tap "Explore the market" || tap "Explore"; sleep 20; shot 1-market; tap Skip; sleep 8; shot 1b
for s in "720x1360 280" "540x1020 210"; do size $s; sleep 12; n=fps-${s%% *}; rec $n 12; echo "== $n"; ffprobe -v error -show_entries stream=width,height,nb_frames,avg_frame_rate -of csv $(ls out/$n.mp4); ffmpeg -v info -i out/$n.mp4 -vf mpdecimate=hi=200:lo=100:frac=0.02 -f null - 2>&1 | grep -oE "frame= *[0-9]+" | tail -1; done
adb shell dumpsys gfxinfo $P | head -20
size 720x1360 280; shot 2; tap "Wallet ›"; sleep 4; shot 3; tap "Connect wallet"; for i in 1 2 3 4; do sleep 4; shot 4-$i; done
adb shell uiautomator dump /sdcard/u.xml; adb shell cat /sdcard/u.xml > out/wallet.xml
tap "Authorize" || tap "Approve" || tap "Allow"; for i in 1 2 3; do sleep 5; shot 5-$i; done
adb logcat -d | grep -E "ReactNativeJS|AndroidRuntime|fakewallet|ANR in" | tail -60 > out/log.txt
true
