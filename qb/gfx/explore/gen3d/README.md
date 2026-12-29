# Image-to-3D assets

An experiment: meshes generated from single images with TRELLIS.2, then cleaned up, reduced to three levels of detail and given baked PBR maps. Open `index.html` from a static server to look around.

```js
import { ASSETS, loadProp, loadPlayer, loadClips } from "./gen3d.js";
const cleat = await loadProp("cleat");                 // THREE.LOD inside; z up, facing +x
const clips = await loadClips();
const player = (await loadPlayer()).make({ jersey: "#1d3f9a", helmet: "#1d3f9a" });
player.play(clips.run);
// each frame: player.mixer.update(dt). player.setLevel(0 | 1 | 2) picks near, mid or far.
```

| File | Triangles (near / mid / far) |
| --- | --- |
| `assets/player.glb` | 23,987 / 7,933 / 4,914 |
| `assets/helmet.glb` | 8,000 / 3,000 / 1,000 |
| `assets/cleat.glb` | 4,000 / 1,200 / 300 |
| `assets/coach.glb` | 8,000 / 2,500 / 800 |
| `assets/clips.glb` | seven clips from the shared library |

All files are glTF 2.0 in yards, +Y up, facing +Z, standing on y = 0. `loadProp` and `make` turn them into the gameday world.

- **player.glb** uses the skeleton, slot names and `midIndices` / `farIndices` extras of the characters workstream. It can replace `<build>.glb` in the renderer prototype. Its skin has its own UV layout, so a loader that lends one build's skin image to another (as the prototype's `characters.js` does) must keep that map with this model when builds are mixed.
- **Props** hold three nodes, `<name>_lod0` to `_lod2`, each with its own material. Their colors are baked in.

## Credits

- Generated with [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) (MIT) and [TRELLIS.2-Turbo](https://huggingface.co/voyager-so/TRELLIS.2-Turbo) (MIT), from original reference images.
- Skin weights transferred from a MakeHuman body (CC0).
- The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. Takes 35_17 and 102_10.
