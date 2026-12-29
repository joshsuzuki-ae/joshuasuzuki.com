#!/bin/sh
# Records the comparison clips. HARNESS=<bench harness> CAPTURE=<copy of capture/shot.mjs beside playwright-core>
set -e
cd "$(dirname "$0")"
DEST=${DEST:-/tmp/showcase}; mkdir -p "$DEST"
export QB="$(cd ../../../.. && pwd)"
CAPTURE=${CAPTURE:-capture/shot.mjs}
A="base;blend==New runtime"
M="base;blend;match"
rec() { n=$1; shift; node film.mjs "$n" "$@"; [ -n "$ONLYREC" ] || node "$CAPTURE" "$n.json" "$DEST/locomotion-$n.mp4"; }
rec moves "$A" "start:0,sprint:1,curve:0@1.2,cut:2,stop:0,backpedalTurn:1,shuffle:1" --len 110 --w 600 --h 540
rec compare "$M" "start:1,cut:0,stop:2,backpedalTurn:2" --len 110 --w 480 --h 540 --notes
rec layers "blend,inertia=0,lock=0==No smoothing, no foot lock;blend==Inertialization and foot lock" "start:2,cut:1,stop:4" --w 600 --h 540
rec snap "$A" "s34/0/15/185" --len 170 --group --w 960 --h 500 --cols 1
