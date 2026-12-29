# Sculpted players

A receiver and a lineman on the shared 28-bone character skeleton, with a runtime that draws each player in one draw call.

| Model | LOD 0 | LOD 1 | LOD 2 |
| --- | ---: | ---: | ---: |
| `models/receiver.glb` | 25,558 | 8,169 | 2,670 |
| `models/lineman.glb` | 25,462 | 8,112 | 2,630 |

`sculpted-players.js` loads a model, applies team colors and skin tone, plays shared clips and switches LOD. Stripes come from a mask texture, so every team color stays changeable.

To use them in the renderer prototype, copy this folder to the same path on that branch, run `git apply qb/gfx/explore/player-sculpt/characters.patch` and open `qb/gfx/render/?sculpted=/qb/gfx/explore/player-sculpt/models/`.

Sources: body topology, weights and skin from MakeHuman (CC0); fabric detail from Poly Haven `cotton_jersey` and `bi_stretch` and ambientCG `Fabric070` (CC0). Everything else is original generated geometry and textures.
