# Turf exploration

A drop-in replacement for `qb/gfx/render/turf.js`. In `world.js`, import `createTurf` from `../explore/turf/turf.js`. Paths assume this folder stays where it is.

```js
const turf = createTurf({ light, assets, theme, aniso, bounds });
scene.add(turf.mesh);          // near-field geometry is a child of mesh
turf.quality(1 | 0.6 | 0);     // high, medium, low; no recompiling
turf.contact(list, scale);     // each frame, before drawing
turf.lines(state, on);
```

Extras: `turf.ready` resolves once the textures are in (the field draws in flat colors until then), `turf.clearWear()` wipes live trampling, and `createTurf` also takes `wear` (0 to about 1.5), `technique`, `tier` and `maps`.

## What it draws

- One opaque ground shader (`glsl.js`, `ground.js`) with its own canopy lighting. It keeps the prototype's shadow maps, haze and vision cone. `turf.js` swaps out three's lighting block through `editLast`, so it depends on the marker strings in `lighting.js`.
- A canopy baked offline from virtual blades. Each texel stores the offset back to its blade's root, so paint follows whole blades.
- Upright cards of tufts mixed with single curved blades within 8 yards of a camera lower than about 5.5 yards (`near.js`).
- Contact shade from the rigs' `foot_*` and `ball_*` bones, falling back to the joints in `list`. (`contact.js`).

## Pages

- `index.html?turf=hybrid&tier=high` runs the prototype with this turf. `turf=proto` shows the original.
- `lab.html?t=hybrid&view=eyes` shows the turf alone. `lab.html?bench` times every technique.

Techniques kept for comparison: `scan`, `flat`, `pom`, `volume`, `shell`, `blades`, `cards`, `relief` (parallax with blades) and `furrow` (parallax under the same cards and blades).

## Credits

| File | Source | License |
|---|---|---|
| `canopy.jpg`, `canopy-n.jpg`, `wear.jpg`, `field.jpg`, `tuft.jpg` | Baked procedurally for this project | |
| `meso.jpg`, `clumps.jpg` | Procedural, mixed with detail from [Grass004](https://ambientcg.com/view?id=Grass004), ambientCG | CC0 |
| `soil.jpg` | [Ground048](https://ambientcg.com/view?id=Ground048), ambientCG | CC0 |
| `scan.jpg`, `scan-n.jpg` | [Grass004](https://ambientcg.com/view?id=Grass004), ambientCG (comparison only) | CC0 |
