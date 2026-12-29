#!/usr/bin/env bash
# Downloads the free sources and tools the character build needs.
#   scripts/qb-gfx-characters/fetch.sh /some/dir
#   GFX_SRC=/some/dir python scripts/qb-gfx-characters/build.py qb/gfx/characters/assets
set -euo pipefail
dir=${1:?usage: fetch.sh DIR}
mkdir -p "$dir"/{mhsys,bvh,accad}
cd "$dir"
get() { curl -fsSL --retry 3 -o "$2" "$1"; }

if [ ! -d mpfb2 ]; then
  git clone -q https://github.com/makehumancommunity/mpfb2.git
  git -C mpfb2 checkout -q 30c159e4632ce72a6c0c6ec9650987cf432608cc
fi
packs=https://files.makehumancommunity.org/asset_packs
get "$packs/makehuman_system_assets/makehuman_system_assets_cc0.zip" system.zip
unzip -qo system.zip -d mhsys 'eyes/*' 'eyebrows/*' 'skins/*male*'
get "$packs/skins02/skins02_cc0.zip" skins02.zip
unzip -qo skins02.zip -d mhsys 'skins/mindfront_aksel_skin/*'

for take in 16_15 35_17 102_10 143_01 143_03; do
  get "https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/$(printf %03d "${take%_*}")/$take.bvh" "bvh/$take.bvh"
done
get https://accad.osu.edu/sites/accad.osu.edu/files/Male2_bvh.zip accad.zip
unzip -qoj accad.zip '*Male2_C7_RunBackwards.bvh' -d accad

[ -f package.json ] || echo '{}' > package.json
npm install --silent meshoptimizer@1 gltf-validator
echo "Now install numpy scipy pillow xatlas in a Python 3.11+ environment."
