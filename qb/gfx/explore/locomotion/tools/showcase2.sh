#!/bin/sh
# Records the second round against an earlier runtime.
#   OLD=<checkout of the earlier runtime, e.g. git worktree> HARNESS=... CAPTURE=<shot.mjs> sh tools/showcase2.sh
set -e
OLD=$(cd "$OLD" && pwd); DEST=${DEST:-/tmp/showcase}; mkdir -p "$DEST"; DEST=$(cd "$DEST" && pwd)
cd "$(dirname "$0")"
export QB="$(cd ../../../.. && pwd)"
CAPTURE=${CAPTURE:-capture/shot.mjs}
shoot() { n=$1; ext=${2:-mp4}; [ -n "$ONLYREC" ] || node "$CAPTURE" "$n.json" "$DEST/locomotion2-$n.$ext"; }
L="$OLD/assets/locomotion.bin==Round 1;.==Round 2"
R="blend,rt=$OLD==Round 1;blend==Round 2"

node preview.mjs sprint-cycle "$L" "sprint" --sheet 6 --w 300 --h 380 --dist 5.6; shoot sprint-cycle jpg
node preview.mjs moves-sheet "." "start_wr#Start from the stance,cut90@1.5#90 degree cut,cut135@1.6#135 degree cut" --sheet 6 --w 300 --h 360 --dist 5.8; shoot moves-sheet jpg

node preview.mjs sprint-slow "$L" "sprint#Sprint cycle" --rate 0.4 --loops 3 --w 560 --h 560; shoot sprint-slow
node preview.mjs authored "." "start_wr#Out of the stance,cut45@1.2#45 degree cut,cut90@1.5#90 degree cut,cut135@1.5#135 degree cut" --rate 0.5 --w 720 --h 560 --dist 6.4; shoot authored
node film.mjs play "$R" "sprint:1,start:0,cut:1,cut:5,cut:7,curve:0@1.2" --len 100 --w 600 --h 560; shoot play
node film.mjs feet "blend,rt=$OLD,clear=0==Round 1 without the lift;blend==Round 2 without the lift" "start:2,cut:2,stop:2" --len 100 --w 600 --h 560; shoot feet
