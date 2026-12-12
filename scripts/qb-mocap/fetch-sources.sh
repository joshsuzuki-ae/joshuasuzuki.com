#!/usr/bin/env bash
# Fetches what the game's players are built from, then says how to rebuild
# the two files the game loads (qb/js/gameday/assets/, see the README there):
#
#   scripts/qb-mocap/fetch-sources.sh [dir]     (default: a folder in $TMPDIR)
#
# Motion: nineteen takes from the Carnegie Mellon University motion capture
# database (mocap.cs.cmu.edu; the database was created with funding from NSF
# EIA-0196217), in B. Hahne's BVH conversion. CMU's terms: the data may be
# copied, modified and redistributed, and included in commercial products;
# it may not be resold as data.
#
# Character: Quaternius's "Universal Base Characters", standard (free)
# version, CC0 1.0. itch.io hands the zip out through a download page, so
# that one is fetched by hand.
set -euo pipefail

dir="${1:-${TMPDIR:-/tmp}/qb-mocap-src}"
mkdir -p "$dir/bvh" "$dir/ubc"

# The takes convert.mjs reads, in its order: run, jog, backpedal, sidestep,
# standing, a crouched backpedal, pushing, a ready stance, an overhand throw,
# a catch, a fall forward, a fall backward, a dive, a walk, getting up from
# his front and from his back, and three acted reactions (very happy,
# happy, sad).
for take in 143_01 16_35 141_31 141_33 140_06 136_11 81_06 77_03 79_91 143_22 90_16 90_18 127_23 16_15 139_16 140_09 79_69 80_43 79_71; do
  subject=$(printf '%03d' "$((10#${take%%_*}))")
  curl -fsSL --retry 3 -o "$dir/bvh/$take.bvh" "https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/$subject/$take.bvh"
done
echo "motion: $(find "$dir/bvh" -name '*.bvh' | wc -l) takes in $dir/bvh"

model=$(find -L "$dir/ubc" -name 'Superhero_Male_FullBody.gltf' -path '*Godot*' | head -n 1)
if [ -z "$model" ]; then
  cat <<EOF
character: not here yet. In a browser, open
  https://quaternius.itch.io/universal-base-characters
choose "Download Now", then "No thanks, just take me to the downloads", take
the Standard zip, and unzip it into $dir/ubc. Then run this again.
EOF
  exit 0
fi

cat <<EOF
character: $model

To rebuild the game's files (each comes out byte for byte as committed):
  node scripts/qb-mocap/convert.mjs "$dir/bvh" qb/js/gameday/assets/mocap.bin
  node scripts/qb-mocap/pack-model.mjs "$model" qb/js/gameday/assets/player.bin
EOF
