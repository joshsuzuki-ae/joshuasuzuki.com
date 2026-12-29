// The football as the new renderer draws it. Stand-in over the earlier
// model until the new look lands; the interface is the one ball.js uses.
import { createFootball } from "./model.js";

// light: the renderer's light (std, shade, U, glsl, look, version?).
// wx: weatherInputs(light). aniso: texture anisotropy.
export function createBallLook(THREE, { light, wx, aniso = 8 }) {
  const f = createFootball(THREE, {
    material: (p) => light.std({ ...p, emissiveIntensity: 0.3, roughness: 0.55 }, { player: true, tag: "ball" }),
    stripes: true, fill: 0.2, rim: 0.4,
  });
  return {
    group: f.group, // holds mesh and every extra; the caller toggles group.visible
    mesh: f.mesh, // named "football", one unit long on local +Y, laces on +X, opaque
    // at [x,y,z]; pose {nose, lace}; size: drawn length in yards.
    // smear: radians of spin blur. vel: world velocity yd/s or null.
    // dt: seconds of play since the last frame (0 when held).
    // camera, pxH: the view and its height in pixels.
    // far: 0..1 how much readability help to give (0 in the hand, 1 in flight).
    // eyes: 0..1 the ball is in the first-person hands.
    // grip: 0..1 hands are closed on it.
    // dirt: 0..1 grass and soil picked up from the turf.
    show(o) { f.show(o); },
    // Called after show(), only while a trail is wanted.
    // at(k): point from the far end (0) to the ball (1). strength 0..1.
    trail({ at, size, camera, strength = 1, tint = 0xffffff }) {
      return f.trail({ at, size, camera, alpha: 0.34 * strength, tint });
    },
    setQuality(level) {}, // 0 best .. 2; must not recompile
    dispose() { f.dispose(); },
  };
}
