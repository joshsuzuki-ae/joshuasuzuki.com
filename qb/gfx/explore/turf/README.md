# Turf exploration

A drop-in replacement for `qb/gfx/render/turf.js`. In `world.js`, import `createTurf` from `../explore/turf/turf.js`. Paths assume this folder stays where it is.

```js
const turf = createTurf({ light, assets, theme, aniso, bounds });
scene.add(turf.mesh);          // near-field geometry is a child of mesh
turf.quality(1 | 0.6 | 0);     // high, medium, low; no recompiling
turf.contact(list, scale);     // each frame, before drawing
turf.lines(state, on);
```

Extras: `turf.ready` resolves once the textures are in (the field draws in flat colors until then), and `turf.clearWear()` wipes live trampling.

- Wear: pass `wear: "lush"` (the default), `"worn"` or a number from 0 to 1.5 to `createTurf`, or call `turf.wear(...)` later.
- Ball: the turf finds the ball mesh in the scene and shades the grass under it. To say where it is instead, call `turf.ball({ x, y, z, axis, length })` or `turf.ball(mesh)`, or pass either as the third argument of `contact()`. `turf.ball(null)` turns the shade off and `turf.ball(undefined)` goes back to finding it.
- `technique`, `tier` and `maps` are for comparison.

## What it draws

- One opaque ground shader (`glsl.js`, `ground.js`) with its own canopy lighting. It keeps the prototype's shadow maps, haze and vision cone. `turf.js` swaps out three's lighting block through `editLast`, so it depends on the marker strings in `lighting.js`.
- A canopy baked offline from virtual blades. Each texel stores the offset back to its blade's root, so paint follows whole blades.
- Standing blades for cameras below about 5 yards (`sward.js`), laid on tiles of several sizes so they reach replay and long-lens shots too. Each blade is an alpha-blended quad with filtered edges, lit and shadowed per vertex. They draw first among transparent objects and do not write depth.
- Cleat gouges placed in clusters between the hashes. The worn setting spreads them and bruises the grass.
- Contact shade from the rigs' `foot_*` and `ball_*` bones, falling back to the joints in `list`, and from the ball (`contact.js`).

## Pages

- `index.html?turf=sward&tier=high` runs the prototype with this turf. `turf=worn` shows the worn field and `turf=proto` the original.
- `lab.html?t=sward&view=replay` shows the turf alone. `lab.html?bench` times the tiers.

Techniques kept for comparison: `scan`, `flat`, `pom`, `volume`, `shell`, `blades`, `cards`, `hybrid` (cards and blades, `near.js`), `relief` (parallax with blades) and `furrow` (parallax under the same cards and blades). They now draw over the newer maps and wear.

## Pages

- `index.html?turf=hybrid&tier=high` runs the prototype with this turf. `turf=proto` shows the original.
- `lab.html?t=hybrid&view=eyes` shows the turf alone. `lab.html?bench` times every technique.

Techniques kept for comparison: `scan`, `flat`, `pom`, `volume`, `shell`, `blades`, `cards`, `relief` (parallax with blades) and `furrow` (parallax under the same cards and blades).

## Credits

| File | Source | License |
|---|---|---|
| `canopy.jpg`, `canopy-n.jpg`, `meso.jpg`, `wear.jpg`, `field.jpg`, `tuft.jpg` | Baked procedurally for this project | |
| `clumps.jpg` | Procedural, mixed with detail from [Grass004](https://ambientcg.com/view?id=Grass004), ambientCG | CC0 |
| `soil.jpg` | [Ground048](https://ambientcg.com/view?id=Ground048), ambientCG | CC0 |
| `scan.jpg`, `scan-n.jpg` | [Grass004](https://ambientcg.com/view?id=Grass004), ambientCG (comparison only) | CC0 |
