#!/bin/sh
# Records the third round against an earlier runtime in live play.
#   OLD=<checkout of the earlier runtime> HARNESS=... CAPTURE=<shot.mjs> sh tools/showcase3.sh
# Record the break hints first with tools/hints.mjs.
set -e
OLD=$(cd "$OLD" && pwd); DEST=${DEST:-/tmp/showcase}; mkdir -p "$DEST"; DEST=$(cd "$DEST" && pwd)
cd "$(dirname "$0")"
export QB="$(cd ../../../.. && pwd)"
CAPTURE=${CAPTURE:-capture/shot.mjs}
node film.mjs play3 "blend,rt=$OLD==Round 2;blend==Round 3" \
"s24/7/160/260#45 degree cut from the route,s07/6/132/232#90 degree cut,s18/9/122/222#Comeback cut,s18/6/116/216#Comeback cut (generated take),s14/19/136/236@1.2#Curved run,s02/7/22/112#Start (generated take),sprint:1" \
  --notes --len 100 --w 640 --h 560
[ -n "$ONLYREC" ] || node "$CAPTURE" play3.json "$DEST/locomotion3-play.mp4"
